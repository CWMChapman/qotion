import type { WorkspaceId } from "@tn/core/contracts";
import { readActivityBySeq, type ReplayActivityRow } from "../../db/activity-replay.ts";
import type { Db } from "../../db/client.ts";
import { isNoticeMessage, type Bus, type BusMessage } from "../../infra/bus/port.ts";
import type { WsLogger } from "./logger.ts";
import { deliverNotice } from "./notices.ts";
import { projectEvent } from "./project.ts";
import type { WsConnection, WsRegistry } from "./registry.ts";

export type { WsLogger };

export interface WsFanoutDeps {
  db: Pick<Db, "orm">;
  bus: Bus;
  getRegistry: () => WsRegistry;
  log: WsLogger;
}

export interface WsFanout {
  onWorkspaceFirstJoin(workspaceId: WorkspaceId): void;
  onWorkspaceLastLeave(workspaceId: WorkspaceId): void;
  deliverRow(conn: WsConnection, row: ReplayActivityRow): void;
  stop(): void;
}

function sendRowToConnection(log: WsLogger, conn: WsConnection, row: ReplayActivityRow): void {
  if (conn.closed || row.seq <= conn.lastSent) return;
  const projected = projectEvent(row, conn.visibleTeamIds, {
    prev: conn.lastSent,
    includeClientMutationId: row.actorKind !== "system" && row.actorId === conn.userId,
    onInvalid: (err) => log.warn({ err, seq: row.seq }, "ws: unparseable stored event"),
  });
  if (projected === null) return;
  conn.send(projected);
  conn.lastSent = row.seq;
}

async function processWorkspaceSeq(deps: WsFanoutDeps, workspaceId: WorkspaceId, seq: number): Promise<void> {
  const conns = [...deps.getRegistry().forWorkspace(workspaceId)];
  if (conns.length === 0) return;
  const live: WsConnection[] = [];
  for (const conn of conns) {
    if (conn.replaying) conn.replayBuffer.push(seq);
    else live.push(conn);
  }
  if (live.length === 0) return;
  // BusMessage.event and .teamId are never read; re-read from DB by seq so live and replay share one parse path.
  const row = await readActivityBySeq(deps.db, workspaceId, seq);
  if (row === null) return;
  for (const conn of live) sendRowToConnection(deps.log, conn, row);
}

export function createWsFanout(deps: WsFanoutDeps): WsFanout {
  const subscriptions = new Map<WorkspaceId, () => void>();
  const queues = new Map<WorkspaceId, Promise<void>>();

  const enqueueSeq = (workspaceId: WorkspaceId, seq: number): void => {
    const prev = queues.get(workspaceId) ?? Promise.resolve();
    const next = prev
      .then(() => processWorkspaceSeq(deps, workspaceId, seq))
      .catch((err) => deps.log.warn({ err, workspaceId, seq }, "ws: fanout failed"));
    queues.set(workspaceId, next);
  };

  const dispatchBusMessage = (workspaceId: WorkspaceId, msg: BusMessage): void => {
    if (isNoticeMessage(msg)) {
      deliverNotice(deps.getRegistry().forWorkspace(workspaceId), msg, deps.log);
      return;
    }
    const kind: unknown = Reflect.get(msg, "kind");
    if (kind === undefined || kind === "activity") {
      enqueueSeq(workspaceId, msg.seq);
      return;
    }
    deps.log.warn({ workspaceId, kind }, "ws: unknown bus message kind");
  };

  return {
    onWorkspaceFirstJoin(workspaceId) {
      if (subscriptions.has(workspaceId)) return;
      subscriptions.set(
        workspaceId,
        deps.bus.subscribe(workspaceId, (msg) => dispatchBusMessage(workspaceId, msg)),
      );
    },
    onWorkspaceLastLeave(workspaceId) {
      const unsub = subscriptions.get(workspaceId);
      if (unsub === undefined) return;
      subscriptions.delete(workspaceId);
      queues.delete(workspaceId);
      unsub();
    },
    deliverRow: (conn, row) => sendRowToConnection(deps.log, conn, row),
    stop() {
      for (const unsub of subscriptions.values()) unsub();
      subscriptions.clear();
      queues.clear();
    },
  };
}
