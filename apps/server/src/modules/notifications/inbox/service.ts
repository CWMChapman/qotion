import {
  NOTIFICATIONS_LIMIT_DEFAULT,
  NotificationId,
  NOTICE_READ_IDS_MAX,
  type ArchiveNotificationsResponse,
  type MarkReadResponse,
  type NotificationItem,
  type NotificationList,
  type UserId,
  type WorkspaceId,
} from "@tn/core/contracts";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type pg from "pg";
import { z } from "zod";
import { scoped, scopedRead } from "../../../db/scoped.ts";
import { runInTx } from "../../../db/tx.ts";
import { AppError } from "../../../errors.ts";
import type { Bus } from "../../../infra/bus/port.ts";
import { noticeRead, noticeRemoved } from "../../../infra/bus/notices.ts";
import { selfOp, type SelfOp } from "../../workspaces/index.ts";
import { renderNotifications, type InboxRenderDeps } from "./render.ts";
import { countRenderableUnread } from "./unread.ts";
import {
  archiveRows,
  getNotificationRowById,
  listNotificationRows,
  markAllRead,
  markReadByIds,
  type NotificationCursor,
} from "./repo.ts";

const CursorPayload = z.object({
  t: z.iso.datetime(),
  id: NotificationId,
});

function encodeCursor(cursor: NotificationCursor): string {
  return Buffer.from(
    JSON.stringify({ t: cursor.createdAt.toISOString(), id: cursor.id }),
    "utf8",
  ).toString("base64url");
}

function decodeCursor(raw: string): NotificationCursor {
  try {
    const json: unknown = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    const parsed = CursorPayload.safeParse(json);
    if (!parsed.success) throw new AppError("VALIDATION_FAILED", "Invalid cursor");
    return { createdAt: new Date(parsed.data.t), id: parsed.data.id };
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError("VALIDATION_FAILED", "Invalid cursor");
  }
}

export interface InboxServiceDeps extends InboxRenderDeps {
  pool: pg.Pool;
  orm: NodePgDatabase;
  bus: Pick<Bus, "publish">;
}

export interface ListInboxInput {
  workspaceId: WorkspaceId;
  cursor?: string | undefined;
  limit?: number | undefined;
  unreadOnly?: boolean | undefined;
  archived?: boolean | undefined;
  /** Include invite notices; an old client never asks (ADR 0013). */
  inviteNotices?: boolean | undefined;
}

export interface ArchiveInput {
  workspaceId: WorkspaceId;
  ids?: readonly NotificationId[] | undefined;
  read?: true | undefined;
  all?: true | undefined;
}

export interface MarkReadInput {
  workspaceId: WorkspaceId;
  ids?: readonly NotificationId[] | undefined;
  all?: true | undefined;
}

export interface InboxService {
  list: SelfOp<ListInboxInput, NotificationList>;
  getById: SelfOp<{ workspaceId: WorkspaceId; notificationId: NotificationId; inviteNotices?: boolean }, NotificationItem>;
  markRead: SelfOp<MarkReadInput, MarkReadResponse>;
  archive: SelfOp<ArchiveInput, ArchiveNotificationsResponse>;
}

async function collectListPage(
  deps: InboxServiceDeps,
  opts: {
    workspaceId: WorkspaceId;
    userId: UserId;
    cursor: NotificationCursor | undefined;
    limit: number;
    unreadOnly: boolean;
    archived: boolean;
    withInvites: boolean;
  },
): Promise<{ items: NotificationItem[]; nextCursor: string | null }> {
  const sr = scopedRead(deps.orm, opts.workspaceId);
  const items: NotificationItem[] = [];
  let cursor = opts.cursor;
  let lastScanned: NotificationCursor | null = null;
  let exhausted = false;

  while (items.length < opts.limit && !exhausted) {
    const remaining = opts.limit - items.length;
    const rows = await listNotificationRows(sr, {
      userId: opts.userId,
      cursor,
      limit: remaining + 1,
      unreadOnly: opts.unreadOnly,
      archived: opts.archived,
    });
    const hasMoreInDb = rows.length > remaining;
    const batch = hasMoreInDb ? rows.slice(0, remaining) : rows;
    if (!hasMoreInDb) exhausted = true;
    if (batch.length === 0) break;

    const rendered = await renderNotifications(
      { orm: deps.orm },
      deps,
      { workspaceId: opts.workspaceId, userId: opts.userId, rows: batch, withInvites: opts.withInvites },
    );
    for (const row of batch) {
      lastScanned = { createdAt: row.createdAt, id: row.id };
      const item = rendered.get(row.id);
      if (item !== undefined) items.push(item);
    }
    cursor = lastScanned ?? undefined;
  }

  const nextCursor = !exhausted && lastScanned !== null ? encodeCursor(lastScanned) : null;
  return { items, nextCursor };
}

async function markReadInTx(
  deps: Pick<InboxServiceDeps, "pool">,
  opts: { workspaceId: WorkspaceId; userId: UserId; now: Date; input: MarkReadInput },
): Promise<NotificationId[] | "all"> {
  return runInTx(deps.pool, async (tx) => {
    const s = scoped(tx, opts.workspaceId);
    let markedIds: NotificationId[] | "all" = [];
    if (opts.input.all === true) {
      await markAllRead(s, { userId: opts.userId, now: opts.now });
      markedIds = "all";
    } else if (opts.input.ids !== undefined) {
      markedIds = await markReadByIds(s, {
        userId: opts.userId,
        ids: opts.input.ids,
        now: opts.now,
      });
    }
    return markedIds;
  });
}

async function markReadAndPublish(
  deps: Pick<InboxServiceDeps, "pool" | "orm" | "bus" | "recipientAccess" | "getWorkspaceRow" | "listMemberIds" | "getUsersByIds" | "getPagesMeta" | "getCommentForNotification" | "getPropertySchemas" | "getBlockExcerpts" | "getTeamForNotification">,
  opts: { workspaceId: WorkspaceId; userId: UserId; now: Date; input: MarkReadInput },
): Promise<MarkReadResponse> {
  if (opts.input.all !== true && opts.input.ids === undefined) {
    throw new AppError("VALIDATION_FAILED", "Send ids or all: true");
  }
  const markedIds = await markReadInTx(deps, opts);
  const unreadCount = await countRenderableUnread(deps, {
    workspaceId: opts.workspaceId,
    userId: opts.userId,
  });
  deps.bus.publish(
    noticeRead({
      workspaceId: opts.workspaceId,
      userId: opts.userId,
      ids: markedIds,
      unreadCount,
    }),
  );
  return { unreadCount };
}

async function archiveAndPublish(
  deps: Parameters<typeof markReadAndPublish>[0],
  opts: { workspaceId: WorkspaceId; userId: UserId; now: Date; input: ArchiveInput },
): Promise<ArchiveNotificationsResponse> {
  const { ids, read, all } = opts.input;
  const which = all === true ? "all" : read === true ? "read" : ids;
  if (which === undefined) throw new AppError("VALIDATION_FAILED", "Send ids, read: true or all: true");

  const moved = await runInTx(deps.pool, (tx) =>
    archiveRows(scoped(tx, opts.workspaceId), { userId: opts.userId, which, now: opts.now }),
  );
  const unreadCount = await countRenderableUnread(deps, { workspaceId: opts.workspaceId, userId: opts.userId });
  // The user's other tabs and devices drop the rows from their inbox.
  for (let at = 0; at < moved.length; at += NOTICE_READ_IDS_MAX) {
    deps.bus.publish(
      noticeRemoved({
        workspaceId: opts.workspaceId,
        userId: opts.userId,
        ids: moved.slice(at, at + NOTICE_READ_IDS_MAX),
        unreadCount,
      }),
    );
  }
  return { unreadCount };
}

/** Personal workspace notification inbox service (`selfOp`, no `withWrite`). */
export function createInboxService(deps: InboxServiceDeps): InboxService {
  return {
    list: selfOp<ListInboxInput, NotificationList>(async (ctx, input) => {
      const limit = input.limit ?? NOTIFICATIONS_LIMIT_DEFAULT;
      const cursor = input.cursor === undefined ? undefined : decodeCursor(input.cursor);
      const unreadOnly = input.unreadOnly ?? false;
      const [{ items, nextCursor }, unreadCount] = await Promise.all([
        collectListPage(deps, {
          workspaceId: input.workspaceId,
          userId: ctx.actor.userId,
          cursor,
          limit,
          unreadOnly,
          archived: input.archived ?? false,
          withInvites: input.inviteNotices === true,
        }),
        countRenderableUnread(deps, { workspaceId: input.workspaceId, userId: ctx.actor.userId }),
      ]);
      return { items, nextCursor, unreadCount };
    }),

    getById: selfOp<{ workspaceId: WorkspaceId; notificationId: NotificationId; inviteNotices?: boolean }, NotificationItem>(
      async (ctx, input) => {
        const row = await getNotificationRowById(scopedRead(deps.orm, input.workspaceId), {
          id: input.notificationId,
          userId: ctx.actor.userId,
        });
        if (row === null) throw new AppError("NOT_FOUND");
        const rendered = await renderNotifications(
          { orm: deps.orm },
          deps,
          { workspaceId: input.workspaceId, userId: ctx.actor.userId, rows: [row], withInvites: input.inviteNotices === true },
        );
        const item = rendered.get(row.id);
        if (item === undefined) throw new AppError("NOT_FOUND");
        return item;
      },
    ),

    markRead: selfOp<MarkReadInput, MarkReadResponse>((ctx, input) =>
      markReadAndPublish(deps, {
        workspaceId: input.workspaceId,
        userId: ctx.actor.userId,
        now: ctx.now,
        input,
      }),
    ),

    archive: selfOp<ArchiveInput, ArchiveNotificationsResponse>((ctx, input) =>
      archiveAndPublish(deps, {
        workspaceId: input.workspaceId,
        userId: ctx.actor.userId,
        now: ctx.now,
        input,
      }),
    ),
  };
}
