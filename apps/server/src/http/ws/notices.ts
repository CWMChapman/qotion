import { WsNotice } from "@tn/core/contracts";
import type { NoticeBusMessage } from "../../infra/bus/port.ts";
import type { WsLogger } from "./logger.ts";
import type { WsConnection } from "./registry.ts";

function toWireNotice(msg: NoticeBusMessage): WsNotice | null {
  const raw =
    msg.notice === "row.derived"
      ? { type: "notice", notice: msg.notice, workspaceId: msg.workspaceId, collectionId: msg.collectionId, rowId: msg.rowId }
      : msg.notice === "notification.created"
      ? {
          type: "notice",
          notice: msg.notice,
          workspaceId: msg.workspaceId,
          notificationId: msg.notificationId,
        }
      : msg.notice === "notification.read" || msg.notice === "notification.removed"
        ? {
            type: "notice",
            notice: msg.notice,
            workspaceId: msg.workspaceId,
            ids: msg.ids,
            unreadCount: msg.unreadCount,
          }
        : {
            type: "notice",
            notice: msg.notice,
            workspaceId: msg.workspaceId,
          };
  const parsed = WsNotice.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function isFor(msg: NoticeBusMessage, conn: WsConnection): boolean {
  if (msg.notice === "workspace.updated") return true;
  if (msg.notice === "row.derived") return conn.visibleTeamIds.has(msg.teamId);
  return conn.userId === msg.recipientUserId;
}

/** Sends a notice to the recipient's sockets in the workspace (`row.derived`: to those that can see the team; `workspace.updated`: to all). */
export function deliverNotice(
  sockets: Iterable<WsConnection>,
  msg: NoticeBusMessage,
  log?: WsLogger,
): void {
  const wire = toWireNotice(msg);
  if (wire === null) {
    log?.warn({ workspaceId: msg.workspaceId, notice: msg.notice }, "ws: invalid notice payload");
    return;
  }
  for (const conn of sockets) {
    if (conn.closed) continue;
    if (conn.workspaceId !== msg.workspaceId) continue;
    if (!isFor(msg, conn)) continue;
    conn.send(wire);
  }
}
