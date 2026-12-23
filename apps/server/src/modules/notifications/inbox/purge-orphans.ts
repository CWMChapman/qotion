import { PageId, WorkspaceId } from "@tn/core/contracts";
import { and, asc, eq, gt, inArray, isNotNull, or, type SQL } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import type { Db } from "../../../db/client.ts";
import type { PagesPort } from "../../content/index.ts";
import { notifications, pageWatches } from "../tables.ts";

const BATCH_SIZE = 500;

export interface NotificationsPurgeOrphansDeps {
  db: Pick<Db, "orm">;
  pages: Pick<PagesPort, "existing">;
}

interface PageScopedTable {
  table: PgTable;
  workspaceId: PgColumn;
  pageId: PgColumn;
}

async function purgeTableOrphans(
  deps: NotificationsPurgeOrphansDeps,
  target: PageScopedTable,
): Promise<void> {
  let cursor: { workspaceId: string; pageId: string } | null = null;
  for (;;) {
    const cursorWhere: SQL | undefined =
      cursor === null
        ? undefined
        : or(
            gt(target.workspaceId, cursor.workspaceId),
            and(eq(target.workspaceId, cursor.workspaceId), gt(target.pageId, cursor.pageId)),
          );
    const pairs: { workspaceId: unknown; pageId: unknown }[] = await deps.db.orm
      .selectDistinct({ workspaceId: target.workspaceId, pageId: target.pageId })
      .from(target.table)
      // Team and workspace notices have no page and are never page orphans.
      .where(and(isNotNull(target.pageId), cursorWhere))
      .orderBy(asc(target.workspaceId), asc(target.pageId))
      .limit(BATCH_SIZE);

    if (pairs.length === 0) return;
    const last = pairs[pairs.length - 1];
    if (last !== undefined) {
      cursor = { workspaceId: String(last.workspaceId), pageId: String(last.pageId) };
    }

    const byWorkspace = new Map<WorkspaceId, PageId[]>();
    for (const pair of pairs) {
      const wsId = WorkspaceId.parse(pair.workspaceId);
      const pgId = PageId.parse(pair.pageId);
      const list = byWorkspace.get(wsId) ?? [];
      list.push(pgId);
      byWorkspace.set(wsId, list);
    }

    for (const [wsId, pageIds] of byWorkspace) {
      const alive = await deps.pages.existing(wsId, pageIds);
      const missing = pageIds.filter((id) => !alive.has(id));
      if (missing.length > 0) {
        await deps.db.orm
          .delete(target.table)
          .where(and(eq(target.workspaceId, wsId), inArray(target.pageId, missing)));
      }
    }

    if (pairs.length < BATCH_SIZE) return;
  }
}

/** Daily job that removes `notifications` and `page_watches` rows of hard-deleted pages. */
export function notificationsPurgeOrphansJob(
  deps: NotificationsPurgeOrphansDeps,
): () => Promise<void> {
  return async () => {
    await purgeTableOrphans(deps, {
      table: notifications,
      workspaceId: notifications.workspaceId,
      pageId: notifications.pageId,
    });
    await purgeTableOrphans(deps, {
      table: pageWatches,
      workspaceId: pageWatches.workspaceId,
      pageId: pageWatches.pageId,
    });
  };
}
