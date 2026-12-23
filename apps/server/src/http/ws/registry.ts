import type { TeamId, UserId, WorkspaceId, WsServerMessage } from "@tn/core/contracts";
import type { WorkspaceAccess } from "../../modules/workspaces/index.ts";

export interface WsConnection {
  readonly id: string;
  readonly userId: UserId;
  readonly sessionId: string;
  workspaceId: WorkspaceId | null;
  visibleTeamIds: Set<TeamId>;
  lastSent: number;
  lastHelloAtMs: number | null;
  helloTimestampsMs: number[];
  inboundTimestampsMs: number[];
  lastActivityAtMs: number;
  replaying: boolean;
  replayBuffer: number[];
  closed: boolean;
  send(msg: WsServerMessage): void;
  close(code?: number, reason?: string): void;
  ping(): void;
}

export interface WsRegistryDeps {
  access: Pick<WorkspaceAccess, "accessFacts" | "readablePageTeamIds">;
  maxSocketsPerUser: number;
  onWorkspaceFirstJoin?: (workspaceId: WorkspaceId) => void;
  onWorkspaceLastLeave?: (workspaceId: WorkspaceId) => void;
}

export interface WsRegistry {
  countForUser(userId: UserId): number;
  add(conn: WsConnection): boolean;
  remove(conn: WsConnection): void;
  joinWorkspace(conn: WsConnection, workspaceId: WorkspaceId, visibleTeamIds: readonly TeamId[]): void;
  forWorkspace(workspaceId: WorkspaceId): ReadonlySet<WsConnection>;
  allConnections(): Iterable<WsConnection>;
  closeUserConnections(userId: UserId, workspaceId?: WorkspaceId): Promise<void>;
  closeSessionConnections(sessionId: string): void;
  closeAll(): void;
}

function addToMapSet<K, V>(map: Map<K, Set<V>>, key: K, value: V): boolean {
  let set = map.get(key);
  const wasEmpty = set === undefined || set.size === 0;
  if (set === undefined) {
    set = new Set();
    map.set(key, set);
  }
  set.add(value);
  return wasEmpty;
}

function removeFromMapSet<K, V>(map: Map<K, Set<V>>, key: K, value: V): boolean {
  const set = map.get(key);
  if (set === undefined) return false;
  set.delete(value);
  if (set.size === 0) {
    map.delete(key);
    return true;
  }
  return false;
}

const EMPTY_SET: ReadonlySet<WsConnection> = new Set();

async function refreshOrCloseConn(opts: {
  conn: WsConnection;
  userId: UserId;
  access: WsRegistryDeps["access"];
  remove: (c: WsConnection) => void;
}): Promise<void> {
  const { conn, userId, access, remove } = opts;
  if (conn.workspaceId === null) return;
  conn.send({ type: "reset", reason: "access_changed" });
  // Fail closed while the reads are in flight: fanout runs concurrently and must not use the old team set.
  conn.visibleTeamIds = new Set();
  const subject = { userId, workspaceId: conn.workspaceId };
  const facts = await access.accessFacts(subject);
  if (facts.membership === null) {
    conn.close(4403, "Forbidden");
    remove(conn);
    return;
  }
  const teams = await access.readablePageTeamIds(subject);
  conn.visibleTeamIds = new Set(teams);
}

export function createWsRegistry(deps: WsRegistryDeps): WsRegistry {
  const all = new Set<WsConnection>();
  const byUser = new Map<UserId, Set<WsConnection>>();
  const bySession = new Map<string, Set<WsConnection>>();
  const byWorkspace = new Map<WorkspaceId, Set<WsConnection>>();

  const leaveWorkspace = (conn: WsConnection): void => {
    if (conn.workspaceId === null) return;
    const wsId = conn.workspaceId;
    conn.workspaceId = null;
    if (removeFromMapSet(byWorkspace, wsId, conn)) deps.onWorkspaceLastLeave?.(wsId);
  };

  const remove = (conn: WsConnection): void => {
    if (!all.delete(conn)) return;
    removeFromMapSet(byUser, conn.userId, conn);
    removeFromMapSet(bySession, conn.sessionId, conn);
    leaveWorkspace(conn);
  };

  return {
    countForUser: (userId) => byUser.get(userId)?.size ?? 0,
    add(conn) {
      if ((byUser.get(conn.userId)?.size ?? 0) >= deps.maxSocketsPerUser) return false;
      all.add(conn);
      addToMapSet(byUser, conn.userId, conn);
      addToMapSet(bySession, conn.sessionId, conn);
      return true;
    },
    remove,
    joinWorkspace(conn, workspaceId, visibleTeamIds) {
      if (conn.workspaceId !== null && conn.workspaceId !== workspaceId) leaveWorkspace(conn);
      conn.visibleTeamIds = new Set(visibleTeamIds);
      if (conn.workspaceId === workspaceId) return;
      conn.workspaceId = workspaceId;
      if (addToMapSet(byWorkspace, workspaceId, conn)) deps.onWorkspaceFirstJoin?.(workspaceId);
    },
    forWorkspace: (workspaceId) => byWorkspace.get(workspaceId) ?? EMPTY_SET,
    allConnections: () => all,
    async closeUserConnections(userId, workspaceId) {
      for (const conn of [...(byUser.get(userId) ?? [])]) {
        if (workspaceId !== undefined && conn.workspaceId !== workspaceId) continue;
        await refreshOrCloseConn({ conn, userId, access: deps.access, remove });
      }
    },
    closeSessionConnections(sessionId) {
      for (const conn of [...(bySession.get(sessionId) ?? [])]) {
        conn.close(4401, "Session revoked");
        remove(conn);
      }
    },
    closeAll() {
      for (const conn of [...all]) {
        conn.close(1001, "Server shutting down");
        remove(conn);
      }
    },
  };
}
