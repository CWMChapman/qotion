import fastifyWebsocket from "@fastify/websocket";
import { WsConnectQuery, type UserId, type WorkspaceId } from "@tn/core/contracts";
import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import type { WebSocket } from "ws";
import type { Db } from "../db/client.ts";
import type { Env } from "../env.ts";
import { AppError } from "../errors.ts";
import type { Auth } from "../infra/auth/port.ts";
import type { Bus } from "../infra/bus/port.ts";
import type { WorkspaceAccess } from "../modules/workspaces/index.ts";
import { REALTIME_LIMIT } from "./rate-limit.ts";
import { assertUpgradeOrigin } from "./security.ts";
import { createWsFanout, type WsFanout, type WsLogger } from "./ws/fanout.ts";
import { handleWsMessage } from "./ws/protocol.ts";
import { createWsRegistry, type WsConnection, type WsRegistry } from "./ws/registry.ts";
import { createWsRevalidator } from "./ws/revalidate.ts";

const MAX_PAYLOAD_BYTES = 1024 * 1024;

export interface WsHubDeps {
  db: Db;
  auth: Auth;
  bus: Bus;
  access: WorkspaceAccess;
  env: Pick<Env, "realtimeMaxSocketsPerUser">;
  now: () => Date;
  revalidateTickMs?: number;
}

export interface WsHub {
  wsPlugin: FastifyPluginAsync;
  closeUserConnections(userId: UserId, workspaceId?: WorkspaceId): Promise<void>;
  closeSessionConnections(sessionId: string): void;
  stop(): void;
  /** Exposed for deterministic unit/integration testing without waiting 60 s. */
  runRevalidateTick(): Promise<void>;
}

declare module "fastify" {
  interface FastifyRequest {
    wsAuth?: { userId: UserId; sessionId: string };
  }
}

function toWebHeaders(raw: FastifyRequest["headers"]): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string") headers.set(key, value);
    else if (Array.isArray(value)) for (const item of value) headers.append(key, item);
  }
  return headers;
}

function rawDataToString(data: Buffer | ArrayBuffer | Buffer[]): string {
  if (typeof data === "string") return data;
  if (Array.isArray(data)) return Buffer.concat(data).toString("utf8");
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString("utf8");
  return data.toString("utf8");
}

function createSocketConnection(
  socket: WebSocket,
  identity: { id: string; userId: UserId; sessionId: string; nowMs: number },
): WsConnection {
  const conn: WsConnection = {
    id: identity.id,
    userId: identity.userId,
    sessionId: identity.sessionId,
    workspaceId: null,
    visibleTeamIds: new Set(),
    lastSent: 0,
    lastHelloAtMs: null,
    helloTimestampsMs: [],
    inboundTimestampsMs: [],
    lastActivityAtMs: identity.nowMs,
    replaying: false,
    replayBuffer: [],
    closed: false,
    send(msg) {
      if (!conn.closed && socket.readyState === 1) socket.send(JSON.stringify(msg));
    },
    close(code, reason) {
      if (conn.closed) return;
      conn.closed = true;
      socket.close(code, reason);
    },
    ping() {
      if (!conn.closed && socket.readyState === 1) socket.ping();
    },
  };
  return conn;
}

function attachSocketHandlers(opts: {
  socket: WebSocket;
  conn: WsConnection;
  deps: WsHubDeps;
  registry: WsRegistry;
  fanout: WsFanout;
  log: WsLogger;
}): void {
  const { socket, conn, deps, registry, fanout, log } = opts;
  let msgQueue = Promise.resolve();
  socket.on("message", (data) => {
    const text = rawDataToString(data);
    msgQueue = msgQueue
      .then(() => handleWsMessage({ db: deps.db, access: deps.access, registry, fanout, now: deps.now, log }, conn, text))
      .catch((err) => log.warn({ err }, "ws: message handler error"));
  });
  socket.on("pong", () => {
    conn.lastActivityAtMs = deps.now().getTime();
  });
  socket.on("close", () => {
    conn.closed = true;
    registry.remove(conn);
  });
}

function buildWsPlugin(opts: {
  deps: WsHubDeps;
  registry: WsRegistry;
  fanout: WsFanout;
  revalidatorStart: () => void;
  stop: () => void;
  setLogger: (log: WsLogger) => void;
  getLogger: () => WsLogger;
}): FastifyPluginAsync {
  let connCounter = 0;
  const { deps, registry, fanout, revalidatorStart, stop, setLogger, getLogger } = opts;
  return async (app) => {
    setLogger(app.log);
    if (!app.hasDecorator("websocketServer")) {
      await app.register(fastifyWebsocket, { options: { maxPayload: MAX_PAYLOAD_BYTES } });
    }
    revalidatorStart();
    app.addHook("onClose", async () => stop());

    app.get(
      "/ws",
      {
        websocket: true,
        config: { rateLimit: REALTIME_LIMIT },
        preHandler: async (req) => {
          const query = WsConnectQuery.safeParse(req.query);
          if (!query.success) throw new AppError("VALIDATION_FAILED");
          assertUpgradeOrigin(req);
          const session = await deps.auth.resolveSession(toWebHeaders(req.headers), query.data.account, query.data.user);
          if (registry.countForUser(session.user.id) >= deps.env.realtimeMaxSocketsPerUser) {
            throw new AppError("RATE_LIMITED");
          }
          req.wsAuth = { userId: session.user.id, sessionId: session.sessionId };
        },
      },
      (socket, req) => {
        if (req.wsAuth === undefined) {
          socket.close(4401, "Unauthenticated");
          return;
        }
        connCounter += 1;
        const conn = createSocketConnection(socket, { ...req.wsAuth, id: `ws-${connCounter}`, nowMs: deps.now().getTime() });
        if (!registry.add(conn)) {
          conn.close(4429, "Too many sockets");
          return;
        }
        attachSocketHandlers({ socket, conn, deps, registry, fanout, log: getLogger() });
      },
    );
  };
}

export function createWsHub(deps: WsHubDeps): WsHub {
  let logger: WsLogger = { warn: () => undefined };

  const fanout = createWsFanout({
    db: deps.db,
    bus: deps.bus,
    getRegistry: () => registry,
    log: { warn: (obj, msg) => logger.warn(obj, msg) },
  });

  const registry = createWsRegistry({
    access: deps.access,
    maxSocketsPerUser: deps.env.realtimeMaxSocketsPerUser,
    onWorkspaceFirstJoin: (wsId) => fanout.onWorkspaceFirstJoin(wsId),
    onWorkspaceLastLeave: (wsId) => fanout.onWorkspaceLastLeave(wsId),
  });

  const revalidator = createWsRevalidator({
    registry,
    auth: deps.auth,
    access: deps.access,
    now: deps.now,
    onError: (err) => logger.warn({ err }, "ws revalidation failed"),
    ...(deps.revalidateTickMs === undefined ? {} : { tickIntervalMs: deps.revalidateTickMs }),
  });

  const stop = (): void => {
    revalidator.stop();
    fanout.stop();
    registry.closeAll();
  };

  const wsPlugin = buildWsPlugin({
    deps,
    registry,
    fanout,
    revalidatorStart: () => revalidator.start(),
    stop,
    setLogger: (log) => {
      logger = log;
    },
    getLogger: () => logger,
  });

  return {
    wsPlugin,
    closeUserConnections: (userId, workspaceId) => registry.closeUserConnections(userId, workspaceId),
    closeSessionConnections: (sessionId) => registry.closeSessionConnections(sessionId),
    stop,
    runRevalidateTick: () => revalidator.runTick(),
  };
}
