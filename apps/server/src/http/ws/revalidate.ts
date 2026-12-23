import type { UserId, WorkspaceId } from "@tn/core/contracts";
import type { Auth } from "../../infra/auth/port.ts";
import type { WorkspaceAccess } from "../../modules/workspaces/index.ts";
import type { WsConnection, WsRegistry } from "./registry.ts";

const DEFAULT_TICK_MS = 60_000;
const DEFAULT_JITTER_MS = 10_000;
const DEFAULT_IDLE_TIMEOUT_MS = 75_000;
const DEFAULT_HEARTBEAT_MS = 25_000;

export interface WsRevalidateDeps {
  registry: WsRegistry;
  auth: Pick<Auth, "validSessionIds">;
  access: Pick<WorkspaceAccess, "accessFacts" | "readablePageTeamIds">;
  now: () => Date;
  /** A failed pass (say, the database is restarting). The next pass still runs. */
  onError: (err: unknown) => void;
  tickIntervalMs?: number;
  jitterMs?: number;
  idleTimeoutMs?: number;
  heartbeatIntervalMs?: number;
  random?: () => number;
}

export interface WsRevalidator {
  start(): void;
  stop(): void;
  runTick(): Promise<void>;
  runHeartbeat(): void;
}

async function refreshGroup(opts: {
  deps: WsRevalidateDeps;
  userId: UserId;
  workspaceId: WorkspaceId;
  conns: WsConnection[];
}): Promise<void> {
  const { deps, userId, workspaceId, conns } = opts;
  const subject = { userId, workspaceId };
  const facts = await deps.access.accessFacts(subject);
  if (facts.membership === null) {
    for (const conn of conns) {
      conn.close(4403, "Forbidden");
      deps.registry.remove(conn);
    }
    return;
  }
  const teams = new Set(await deps.access.readablePageTeamIds(subject));
  for (const conn of conns) conn.visibleTeamIds = new Set(teams);
}

async function executeRevalidateTick(deps: WsRevalidateDeps): Promise<void> {
  const all = [...deps.registry.allConnections()];
  if (all.length === 0) return;

  const valid = await deps.auth.validSessionIds([...new Set(all.map((c) => c.sessionId))]);
  const remaining: WsConnection[] = [];
  for (const conn of all) {
    if (!valid.has(conn.sessionId)) {
      conn.close(4401, "Session expired");
      deps.registry.remove(conn);
    } else {
      remaining.push(conn);
    }
  }

  const groups = new Map<string, { userId: UserId; workspaceId: WorkspaceId; conns: WsConnection[] }>();
  for (const conn of remaining) {
    if (conn.workspaceId === null) continue;
    const key = `${conn.userId}:${conn.workspaceId}`;
    let group = groups.get(key);
    if (group === undefined) {
      group = { userId: conn.userId, workspaceId: conn.workspaceId, conns: [] };
      groups.set(key, group);
    }
    group.conns.push(conn);
  }
  for (const group of groups.values()) {
    await refreshGroup({ deps, ...group });
  }
}

export function createWsRevalidator(deps: WsRevalidateDeps): WsRevalidator {
  const tickIntervalMs = deps.tickIntervalMs ?? DEFAULT_TICK_MS;
  const jitterMs = deps.jitterMs ?? DEFAULT_JITTER_MS;
  const idleTimeoutMs = deps.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
  const heartbeatIntervalMs = deps.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_MS;
  const random = deps.random ?? Math.random;

  let tickTimer: ReturnType<typeof setTimeout> | undefined;
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  let stopped = false;

  const scheduleTick = (): void => {
    if (stopped) return;
    const offset = Math.round((random() * 2 - 1) * jitterMs);
    const delay = Math.max(1_000, tickIntervalMs + offset);
    // Why the catch: nothing awaits this promise, so an uncaught rejection would end the process.
    tickTimer = setTimeout(() => void executeRevalidateTick(deps).catch(deps.onError).finally(scheduleTick), delay);
    tickTimer.unref();
  };

  const runHeartbeat = (): void => {
    const nowMs = deps.now().getTime();
    for (const conn of [...deps.registry.allConnections()]) {
      if (nowMs - conn.lastActivityAtMs > idleTimeoutMs) {
        conn.close(4408, "Idle timeout");
        deps.registry.remove(conn);
      } else {
        conn.ping();
      }
    }
  };

  return {
    start() {
      stopped = false;
      scheduleTick();
      heartbeatTimer = setInterval(runHeartbeat, heartbeatIntervalMs);
      heartbeatTimer.unref();
    },
    stop() {
      stopped = true;
      if (tickTimer !== undefined) clearTimeout(tickTimer);
      if (heartbeatTimer !== undefined) clearInterval(heartbeatTimer);
      tickTimer = undefined;
      heartbeatTimer = undefined;
    },
    runTick: () => executeRevalidateTick(deps),
    runHeartbeat,
  };
}
