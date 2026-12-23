import fastifyWebsocket from "@fastify/websocket";
import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import type { RawData, WebSocket } from "ws";
import type { UserId } from "@tn/core/contracts";
import { REALTIME_LIMIT } from "../../../../http/rate-limit.ts";
import { CLOSE_UNSUPPORTED, MAX_PAYLOAD_BYTES } from "./limits.ts";
import type { UpgradeInfo, UpgradeRequest } from "./upgrade.ts";

/** One accepted socket: feed it inbound frames and its close. */
export type SocketSession = {
  message(data: Uint8Array): void;
  close(code: number, reason: string): void;
};

export type CollabRouteHandlers = {
  authenticateUpgrade(req: UpgradeRequest): Promise<UpgradeInfo>;
  /** Throws RATE_LIMITED while the user is at the socket cap (the strict check happens again in `accept`). */
  assertCapacity(userId: UserId): void;
  accept(socket: WebSocket, request: Request, info: UpgradeInfo): SocketSession | null;
  /** Runs when the app closes. */
  stop(): Promise<void>;
};

function toBytes(data: RawData): Uint8Array {
  if (Array.isArray(data)) return Buffer.concat(data);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

export type CollabPlugin = FastifyPluginAsync;

/**
 * `GET /collab` (WebSocket). Everything before the upgrade is a normal HTTP failure (400/401/403/429); the socket
 * is only accepted once the caller is a signed-in user under the cap. The composition root registers
 * `@fastify/websocket` once for the whole app; this plugin registers it only when nobody has (standalone tests).
 */
export function collabRoutes(handlers: CollabRouteHandlers): CollabPlugin {
  const upgrades = new WeakMap<FastifyRequest, UpgradeInfo>();
  return async (app) => {
    if (!app.hasDecorator("websocketServer")) {
      await app.register(fastifyWebsocket, { options: { maxPayload: MAX_PAYLOAD_BYTES } });
    }
    app.addHook("onClose", async () => handlers.stop());
    app.get(
      "/collab",
      {
        websocket: true,
        config: { rateLimit: REALTIME_LIMIT },
        preValidation: async (req) => {
          upgrades.set(req, await handlers.authenticateUpgrade(req));
        },
        preHandler: async (req) => {
          const info = upgrades.get(req);
          if (info !== undefined) handlers.assertCapacity(info.userId);
        },
      },
      (socket, req) => {
        const info = upgrades.get(req);
        if (info === undefined) return socket.close(1011, "no-session");
        // Hocuspocus only needs the URL; cookies and other headers stay out of its hook payloads.
        const session = handlers.accept(socket, new Request(`http://collab.invalid${req.url}`), info);
        if (session === null) return;
        socket.on("message", (data, isBinary) => {
          if (!isBinary) return socket.close(CLOSE_UNSUPPORTED, "binary-only");
          session.message(toBytes(data));
        });
        socket.on("close", (code, reason) => session.close(code, reason.toString()));
      },
    );
  };
}
