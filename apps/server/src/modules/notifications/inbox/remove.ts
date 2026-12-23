import { NOTICE_READ_IDS_MAX, type CommentId, type NotificationId, type PageId, type UserId, type WorkspaceId } from "@tn/core/contracts";
import type { Db } from "../../../db/client.ts";
import { scoped, scopedRead } from "../../../db/scoped.ts";
import { runInTx } from "../../../db/tx.ts";
import { noticeRemoved } from "../../../infra/bus/notices.ts";
import type { Bus } from "../../../infra/bus/port.ts";
import type { InboxRenderDeps } from "./render.ts";
import { deleteForComment, listForPages } from "./repo.ts";
import { countRenderableUnread } from "./unread.ts";

export interface RemoveNotificationsDeps {
  db: Db;
  bus: Pick<Bus, "publish">;
  /** The inbox's own render deps, so the pushed badge count matches the one the inbox serves. */
  inboxRender: InboxRenderDeps;
}

/** Deletes every notification about a deleted comment and tells each recipient's open inboxes. */
export async function removeCommentNotifications(
  deps: RemoveNotificationsDeps,
  opts: { workspaceId: WorkspaceId; pageId: PageId; commentId: CommentId },
): Promise<void> {
  const removed = await runInTx(deps.db.pool, async (tx) =>
    deleteForComment(scoped(tx, opts.workspaceId), { pageId: opts.pageId, commentId: opts.commentId }),
  );

  await tellRecipients(deps, { workspaceId: opts.workspaceId, rows: removed, dropRows: true });
}

/**
 * Pages were trashed, restored or deleted for good: pushes each recipient's new badge count. The rows are
 * kept (a restore brings them back). `hidden` names the ids that left the inbox; otherwise the notice
 * carries no ids, which tells the client to fetch its list again.
 */
export async function refreshPageNotifications(
  deps: RemoveNotificationsDeps,
  opts: { workspaceId: WorkspaceId; pageIds: readonly PageId[]; hidden: boolean },
): Promise<void> {
  const rows = await listForPages(scopedRead(deps.db.orm, opts.workspaceId), opts.pageIds);
  await tellRecipients(deps, { workspaceId: opts.workspaceId, rows, dropRows: opts.hidden });
}

async function tellRecipients(
  deps: RemoveNotificationsDeps,
  opts: { workspaceId: WorkspaceId; rows: readonly { id: NotificationId; userId: UserId }[]; dropRows: boolean },
): Promise<void> {
  const byUser = new Map<UserId, NotificationId[]>();
  for (const row of opts.rows) {
    byUser.set(row.userId, [...(byUser.get(row.userId) ?? []), row.id]);
  }
  for (const [userId, all] of byUser) {
    const unreadCount = await countRenderableUnread(
      { ...deps.inboxRender, orm: deps.db.orm },
      { workspaceId: opts.workspaceId, userId },
    );
    const ids = opts.dropRows ? all : [];
    let at = 0;
    do {
      const chunk = ids.slice(at, at + NOTICE_READ_IDS_MAX);
      deps.bus.publish(noticeRemoved({ workspaceId: opts.workspaceId, userId, ids: chunk, unreadCount }));
      at += NOTICE_READ_IDS_MAX;
    } while (at < ids.length);
  }
}
