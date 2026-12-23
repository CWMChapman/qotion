import {
  type CommentId,
  NotificationId,
  PageId,
  UserId,
  WorkspaceId,
  type NotificationPayload,
  TeamId,
} from "@tn/core/contracts";
import { and, count, desc, eq, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import type { Db } from "../../../db/client.ts";
import type { Scoped, ScopedRead } from "../../../db/scoped.ts";
import type { WriteTx } from "../../../db/tx.ts";
import { notifications } from "../tables.ts";

export interface NotificationRow {
  id: NotificationId;
  workspaceId: WorkspaceId;
  userId: UserId;
  pageId: PageId | null;
  teamId?: TeamId | null;
  type: string;
  payload: unknown;
  dedupeKey: string;
  createdAt: Date;
  readAt: Date | null;
}

export interface InsertNotificationRow {
  id: NotificationId;
  workspaceId: WorkspaceId;
  userId: UserId;
  pageId: PageId | null;
  teamId?: TeamId | null;
  type:
    | "mention"
    | "comment"
    | "status_change"
    | "team_join_request"
    | "team_join_approved"
    | "team_added"
    | "role_changed"
    | "person_assigned"
    | "invite_accepted"
    | "invite_declined";
  payload: NotificationPayload;
  dedupeKey: string;
  createdAt?: Date | undefined;
}

export interface NotificationCursor {
  createdAt: Date;
  id: NotificationId;
}

function toNotificationRow(row: {
  id: string;
  workspaceId: string;
  userId: string;
  pageId: string | null;
  teamId: string | null;
  type: string;
  payload: unknown;
  dedupeKey: string;
  createdAt: Date;
  readAt: Date | null;
}): NotificationRow {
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

/** Own rows only (Scope rule): returns the workspace id of a notification, or null when missing/foreign. */
export async function locateNotification(
  db: Pick<Db, "orm">,
  opts: { id: NotificationId; userId: UserId },
): Promise<{ workspaceId: WorkspaceId } | null> {
  const [row] = await db.orm
    .select({ workspaceId: notifications.workspaceId })
    .from(notifications)
    .where(and(eq(notifications.id, opts.id), eq(notifications.userId, opts.userId)))
    .limit(1);
  if (row === undefined) return null;
  return { workspaceId: WorkspaceId.parse(row.workspaceId) };
}

/** Inserts notification rows with `(user_id, dedupe_key)` conflict ignore; returns inserted rows. */
export async function insertMany(
  tx: WriteTx,
  rows: readonly InsertNotificationRow[],
): Promise<NotificationRow[]> {
  if (rows.length === 0) return [];
  const inserted = await tx.orm
    .insert(notifications)
    .values(
      rows.map((r) => ({
        id: r.id,
        workspaceId: r.workspaceId,
        userId: r.userId,
        pageId: r.pageId,
        teamId: r.teamId ?? null,
        type: r.type,
        payload: r.payload,
        dedupeKey: r.dedupeKey,
        ...(r.createdAt === undefined ? {} : { createdAt: r.createdAt }),
      })),
    )
    .onConflictDoNothing({ target: [notifications.userId, notifications.dedupeKey] })
    .returning();
  return inserted.map(toNotificationRow);
}

/** Lists notification rows for `userId` in the scoped workspace ordered by `(created_at DESC, id DESC)`. */
export async function listNotificationRows(
  s: ScopedRead,
  opts: {
    userId: UserId;
    cursor?: NotificationCursor | undefined;
    limit: number;
    unreadOnly: boolean;
    /** Only archived rows; by default only the rows still in the inbox. */
    archived?: boolean | undefined;
  },
): Promise<NotificationRow[]> {
  const filters = [
    eq(notifications.workspaceId, s.workspaceId),
    eq(notifications.userId, opts.userId),
    opts.archived === true ? isNotNull(notifications.archivedAt) : isNull(notifications.archivedAt),
  ];
  if (opts.unreadOnly) filters.push(isNull(notifications.readAt));
  if (opts.cursor !== undefined) {
    const cursorCond = or(
      lt(notifications.createdAt, opts.cursor.createdAt),
      and(eq(notifications.createdAt, opts.cursor.createdAt), lt(notifications.id, opts.cursor.id)),
    );
    if (cursorCond !== undefined) filters.push(cursorCond);
  }
  const rows = await s.orm
    .select()
    .from(notifications)
    .where(and(...filters))
    .orderBy(desc(notifications.createdAt), desc(notifications.id))
    .limit(opts.limit);
  return rows.map(toNotificationRow);
}

/** Fetches a single notification row for `userId` in the scoped workspace, or `null`. */
export async function getNotificationRowById(
  s: ScopedRead,
  opts: { id: NotificationId; userId: UserId },
): Promise<NotificationRow | null> {
  const [row] = await s.orm
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.workspaceId, s.workspaceId),
        eq(notifications.userId, opts.userId),
        eq(notifications.id, opts.id),
      ),
    )
    .limit(1);
  return row === undefined ? null : toNotificationRow(row);
}

/** Counts unread notifications for `userId` in the scoped workspace. */
export async function countUnread(s: ScopedRead, userId: UserId): Promise<number> {
  const [row] = await s.orm
    .select({ total: count() })
    .from(notifications)
    .where(
      and(
        eq(notifications.workspaceId, s.workspaceId),
        eq(notifications.userId, userId),
        isNull(notifications.readAt),
        isNull(notifications.archivedAt),
      ),
    );
  return Number(row?.total ?? 0);
}

/** Marks the caller's unread notifications in `ids` read; foreign or other-workspace ids are ignored. */
export async function markReadByIds(
  s: Scoped,
  opts: { userId: UserId; ids: readonly NotificationId[]; now: Date },
): Promise<NotificationId[]> {
  if (opts.ids.length === 0) return [];
  const updated = await s.tx.orm
    .update(notifications)
    .set({ readAt: opts.now })
    .where(
      and(
        eq(notifications.workspaceId, s.workspaceId),
        eq(notifications.userId, opts.userId),
        inArray(notifications.id, [...opts.ids]),
        isNull(notifications.readAt),
      ),
    )
    .returning({ id: notifications.id });
  return updated.map((r) => NotificationId.parse(r.id));
}

/** Marks all unread notifications for `userId` in the scoped workspace read. */
export async function markAllRead(
  s: Scoped,
  opts: { userId: UserId; now: Date },
): Promise<void> {
  await s.tx.orm
    .update(notifications)
    .set({ readAt: opts.now })
    .where(
      and(
        eq(notifications.workspaceId, s.workspaceId),
        eq(notifications.userId, opts.userId),
        isNull(notifications.readAt),
      ),
    );
}

/** Archives the caller's inbox rows: the given ids, only the read ones, or all. Returns the ids moved. */
export async function archiveRows(
  s: Scoped,
  opts: { userId: UserId; which: readonly NotificationId[] | "read" | "all"; now: Date },
): Promise<NotificationId[]> {
  const filters = [
    eq(notifications.workspaceId, s.workspaceId),
    eq(notifications.userId, opts.userId),
    isNull(notifications.archivedAt),
  ];
  if (opts.which === "read") filters.push(isNotNull(notifications.readAt));
  else if (opts.which !== "all") filters.push(inArray(notifications.id, [...opts.which]));
  const updated = await s.tx.orm
    .update(notifications)
    .set({ archivedAt: opts.now })
    .where(and(...filters))
    .returning({ id: notifications.id });
  return updated.map((r) => NotificationId.parse(r.id));
}

/** Deletes every user's notifications about one comment in the scoped workspace; returns what was removed. */
export async function deleteForComment(
  s: Scoped,
  opts: { pageId: PageId; commentId: CommentId },
): Promise<{ id: NotificationId; userId: UserId }[]> {
  const removed = await s.tx.orm
    .delete(notifications)
    .where(
      and(
        eq(notifications.workspaceId, s.workspaceId),
        eq(notifications.pageId, opts.pageId),
        sql`${notifications.payload}->>'commentId' = ${opts.commentId}`,
      ),
    )
    .returning({ id: notifications.id, userId: notifications.userId });
  return removed.map((r) => ({ id: NotificationId.parse(r.id), userId: UserId.parse(r.userId) }));
}

/** Every user's notifications about any of `pageIds` in the scoped workspace, archived ones included. */
export async function listForPages(
  s: ScopedRead,
  pageIds: readonly PageId[],
): Promise<{ id: NotificationId; userId: UserId }[]> {
  if (pageIds.length === 0) return [];
  const rows = await s.orm
    .select({ id: notifications.id, userId: notifications.userId })
    .from(notifications)
    .where(and(eq(notifications.workspaceId, s.workspaceId), inArray(notifications.pageId, [...pageIds])));
  return rows.map((r) => ({ id: NotificationId.parse(r.id), userId: UserId.parse(r.userId) }));
}
