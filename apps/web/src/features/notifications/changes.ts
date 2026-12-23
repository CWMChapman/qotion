// What changes the list besides loading it: archiving here, and live notices from elsewhere.
import { type NotificationItem, WsNotice } from "@tn/core/contracts";
import type { ArchiveTarget } from "./api.ts";
import { errorMessage, type Internals, loadList, refreshCountAction, setState } from "./list.ts";

function isArchived(item: NotificationItem, target: ArchiveTarget): boolean {
  if ("ids" in target) return target.ids.includes(item.id);
  return "all" in target || item.readAt !== null;
}

/** Removes the rows at once; the server's count wins, and a failure puts them back. */
export async function archiveAction(internals: Internals, target: ArchiveTarget): Promise<void> {
  const ctx = internals.ctx;
  if (ctx === null || internals.state.archived) return;
  const prevItems = internals.state.items;
  const prevUnread = internals.state.unreadCount;
  const items = prevItems.filter((item) => !isArchived(item, target));
  const unreadGone = prevItems.filter((item) => item.readAt === null && isArchived(item, target)).length;
  // A list still in flight predates this and would bring the rows back: drop it.
  const superseded = internals.state.loading;
  if (superseded) internals.loadSeq += 1;
  const unreadCount = "all" in target ? 0 : Math.max(0, prevUnread - unreadGone);
  setState(internals, { items, unreadCount, loading: false, error: null });

  try {
    const res = await internals.api.archive(ctx, target, internals.newId());
    setState(internals, { unreadCount: res.unreadCount });
    // Rows further down move up into the page.
    const refill = internals.state.nextCursor !== null && (!("ids" in target) || internals.state.items.length === 0);
    if (superseded || refill) await loadList(internals, ctx);
  } catch (err) {
    setState(internals, { items: prevItems, unreadCount: prevUnread, error: errorMessage(err) });
  }
}

async function addCreated(internals: Internals, notificationId: NotificationItem["id"]): Promise<void> {
  const ctx = internals.ctx;
  if (ctx === null) return;
  if (internals.state.items.some((item) => item.id === notificationId)) return;
  setState(internals, { unreadCount: internals.state.unreadCount + 1 });
  // A new notice never belongs to the Archived list.
  if (internals.state.archived) return;
  try {
    const item = await internals.api.get(ctx, notificationId);
    if (internals.ctx?.workspaceId !== ctx.workspaceId || internals.state.archived) return;
    if (internals.state.items.some((existing) => existing.id === item.id)) return;
    setState(internals, { items: [item, ...internals.state.items] });
  } catch {
    // Deleted or unreadable before the fetch: take the server's count instead of our +1.
    await refreshCountAction(internals);
  }
}

async function applyRemoved(
  internals: Internals,
  notice: Extract<WsNotice, { notice: "notification.removed" }>,
  hit: (item: NotificationItem) => boolean,
): Promise<void> {
  const ctx = internals.ctx;
  if (ctx === null) return;
  // Removed means archived, deleted or trashed: the Archived list can gain rows as well as lose them.
  // No ids means rows may have come back (a page restored from Trash): fetch the list again.
  if (internals.state.archived || internals.state.loading || notice.ids.length === 0) {
    setState(internals, { unreadCount: notice.unreadCount });
    return loadList(internals, ctx);
  }
  setState(internals, { items: internals.state.items.filter((item) => !hit(item)), unreadCount: notice.unreadCount });
}

export async function handleNoticeAction(internals: Internals, raw: unknown): Promise<void> {
  const parsed = WsNotice.safeParse(raw);
  if (!parsed.success) return;
  const notice = parsed.data;
  const ctx = internals.ctx;
  if (ctx === null || notice.workspaceId !== ctx.workspaceId || notice.notice === "favorites.changed" || notice.notice === "row.derived" || notice.notice === "workspace.updated") return;

  if (notice.notice === "notification.created") {
    // A list in flight may predate the notice and would drop the new row: ask again.
    if (internals.state.loading) return loadList(internals, ctx);
    return addCreated(internals, notice.notificationId);
  }

  const idSet = notice.ids === "all" ? null : new Set<string>(notice.ids);
  const hit = (item: NotificationItem): boolean => idSet === null || idSet.has(item.id);
  const at = internals.now().toISOString();
  if (notice.notice === "notification.read") {
    const items = internals.state.items.map((item) => (hit(item) ? { ...item, readAt: item.readAt ?? at } : item));
    setState(internals, { items, unreadCount: notice.unreadCount });
    return;
  }

  return applyRemoved(internals, notice, hit);
}
