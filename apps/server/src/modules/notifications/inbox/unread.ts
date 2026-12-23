import type { UserId, WorkspaceId } from "@tn/core/contracts";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { scopedRead } from "../../../db/scoped.ts";
import { renderNotifications, type InboxRenderDeps } from "./render.ts";
import { countUnread, listNotificationRows, type NotificationCursor } from "./repo.ts";

const SCAN_BATCH = 200;
/** Unread rows rendered per count; rows past this are counted raw, which only matters for huge backlogs. */
const SCAN_MAX = 2_000;

/**
 * Unread count of the notifications the inbox would actually show: rows whose page is unreadable or
 * trashed, or whose source comment is deleted, are skipped, so the badge never exceeds the list.
 */
export async function countRenderableUnread(
  deps: InboxRenderDeps & { orm: NodePgDatabase },
  opts: { workspaceId: WorkspaceId; userId: UserId },
): Promise<number> {
  const sr = scopedRead(deps.orm, opts.workspaceId);
  let cursor: NotificationCursor | undefined;
  let scanned = 0;
  let visible = 0;
  for (;;) {
    const rows = await listNotificationRows(sr, { userId: opts.userId, cursor, limit: SCAN_BATCH, unreadOnly: true });
    if (rows.length === 0) return visible;
    const rendered = await renderNotifications({ orm: deps.orm }, deps, { ...opts, rows, withInvites: true });
    visible += rendered.size;
    scanned += rows.length;
    const last = rows[rows.length - 1];
    if (rows.length < SCAN_BATCH || last === undefined) return visible;
    if (scanned >= SCAN_MAX) {
      const total = await countUnread(sr, opts.userId);
      return visible + Math.max(0, total - scanned);
    }
    cursor = { createdAt: last.createdAt, id: last.id };
  }
}
