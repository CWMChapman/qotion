import { NotificationId, PageId, TeamId, UserId, WorkspaceId, type NotificationItem } from "@tn/core/contracts";
import { eq } from "drizzle-orm";
import type { Db } from "../../../db/client.ts";
import { isDirectKind } from "../fanout/gates.ts";
import type { NotificationRow } from "../inbox/repo.ts";
import { notifications } from "../tables.ts";

export type NotificationRecord = typeof notifications.$inferSelect;

export function toNotificationRow(row: NotificationRecord): NotificationRow {
  return {
    id: NotificationId.parse(row.id),
    workspaceId: WorkspaceId.parse(row.workspaceId),
    userId: UserId.parse(row.userId),
    pageId: row.pageId === null ? null : PageId.parse(row.pageId),
    teamId: row.teamId === null ? null : TeamId.parse(row.teamId),
    type: row.type,
    payload: row.payload,
    dedupeKey: row.dedupeKey,
    createdAt: row.createdAt,
    readAt: row.readAt,
  };
}

/** Loads one notification for a delivery job; `null` when the row no longer exists. */
export async function selectNotification(
  db: Pick<Db, "orm">,
  id: NotificationId,
): Promise<{ record: NotificationRecord; row: NotificationRow } | null> {
  const [record] = await db.orm.select().from(notifications).where(eq(notifications.id, id)).limit(1);
  if (record === undefined) return null;
  return { record, row: toNotificationRow(record) };
}

/** Channel gate from stored prefs: muted blocks everything; `mentions` lets only direct rows (mentions, team notices) through. */
export function levelAllows(level: string, muted: boolean, type: NotificationItem["type"] | string): boolean {
  return !muted && (level === "all" || (level === "mentions" && isDirectKind(type)));
}
