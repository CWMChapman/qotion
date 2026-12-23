import { and, asc, desc, eq, gte, type SQLWrapper } from "drizzle-orm";
import { UserId, type PageId, type WorkspaceId } from "@tn/core/contracts";
import type { Db } from "../../../../db/client.ts";
import { scopedRead, type Scoped } from "../../../../db/scoped.ts";
import { pageEditors } from "./tables.ts";

export type UpsertEditorsInput = {
  pageId: PageId;
  userIds: readonly UserId[];
  now: Date;
};

export async function upsertEditors(s: Scoped, input: UpsertEditorsInput): Promise<void> {
  const uniqueIds = [...new Set(input.userIds)];
  if (uniqueIds.length === 0) return;

  await s.tx.orm
    .insert(pageEditors)
    .values(
      uniqueIds.map((userId) => ({
        workspaceId: s.workspaceId,
        pageId: input.pageId,
        userId,
        lastAt: input.now,
      })),
    )
    .onConflictDoUpdate({
      target: [pageEditors.workspaceId, pageEditors.pageId, pageEditors.userId],
      set: { lastAt: input.now },
    });
}

export async function listRecentEditors(
  s: ReturnType<typeof scopedRead>,
  opts: { pageId: PageId; since: Date },
): Promise<{ userId: UserId; lastAt: Date }[]> {
  const rows = await s.orm
    .select({ userId: pageEditors.userId, lastAt: pageEditors.lastAt })
    .from(pageEditors)
    .where(
      and(
        eq(pageEditors.workspaceId, s.workspaceId),
        eq(pageEditors.pageId, opts.pageId),
        gte(pageEditors.lastAt, opts.since),
      ),
    )
    .orderBy(desc(pageEditors.lastAt), asc(pageEditors.userId));

  return rows.map((row) => ({
    userId: UserId.parse(row.userId),
    lastAt: row.lastAt,
  }));
}

/**
 * The newest body edit of the outer query's page, for `LEFT JOIN LATERAL` (`page_editors_recent_idx`).
 * Ties on `last_at` go to the lowest user id, as in `listRecentEditors`.
 */
export function latestEditorSql(orm: Db["orm"], page: { workspaceId: SQLWrapper; pageId: SQLWrapper }) {
  return orm
    .select({ editedAt: pageEditors.lastAt, editedBy: pageEditors.userId })
    .from(pageEditors)
    .where(and(eq(pageEditors.workspaceId, page.workspaceId), eq(pageEditors.pageId, page.pageId)))
    .orderBy(desc(pageEditors.lastAt), asc(pageEditors.userId))
    .limit(1)
    .as("latest_editor");
}

export async function recentEditors(
  db: Pick<Db, "orm">,
  opts: { workspaceId: WorkspaceId; pageId: PageId; since: Date },
): Promise<{ userId: UserId; lastAt: Date }[]> {
  return listRecentEditors(scopedRead(db.orm, opts.workspaceId), {
    pageId: opts.pageId,
    since: opts.since,
  });
}
