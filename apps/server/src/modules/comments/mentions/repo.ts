import { and, asc, eq, gt, inArray, isNotNull, isNull, lt, or } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { MentionId, PageId, UserId, WorkspaceId, type CommentId } from "@tn/core/contracts";
import type { WriteTx } from "../../../db/tx.ts";
import { mentions } from "../tables.ts";

export type MentionInsertRow = {
  id: MentionId;
  workspaceId: WorkspaceId;
  pageId: PageId;
  userId: UserId;
  createdBy: UserId | null;
  sourceKey: string;
  commentId: CommentId | null;
  createdAt: Date;
};

export type BodyMentionRow = {
  id: MentionId;
  pageId: PageId;
  userId: UserId;
  createdBy: UserId | null;
  sourceKey: string;
  removedAt: Date | null;
  createdAt: Date;
};

/** Inserts mention rows, skipping conflicts on `(workspace_id, page_id, source_key, user_id)`; returns inserted ids. */
export async function insertMentions(tx: WriteTx, rows: readonly MentionInsertRow[]): Promise<MentionId[]> {
  if (rows.length === 0) return [];
  const inserted = await tx.orm
    .insert(mentions)
    .values([...rows])
    .onConflictDoNothing({
      target: [mentions.workspaceId, mentions.pageId, mentions.sourceKey, mentions.userId],
    })
    .returning({ id: mentions.id });
  return inserted.map((r) => MentionId.parse(r.id));
}

/** Lists all body-mention rows for a page, including 24 h tombstones (`removed_at` set). */
export async function listBodyMentions(
  tx: WriteTx,
  opts: { workspaceId: WorkspaceId; pageId: PageId },
): Promise<BodyMentionRow[]> {
  const rows = await tx.orm
    .select({
      id: mentions.id,
      pageId: mentions.pageId,
      userId: mentions.userId,
      createdBy: mentions.createdBy,
      sourceKey: mentions.sourceKey,
      removedAt: mentions.removedAt,
      createdAt: mentions.createdAt,
    })
    .from(mentions)
    .where(and(eq(mentions.workspaceId, opts.workspaceId), eq(mentions.pageId, opts.pageId), isNull(mentions.commentId)));
  return rows.map((r) => ({
    id: MentionId.parse(r.id),
    pageId: PageId.parse(r.pageId),
    userId: UserId.parse(r.userId),
    createdBy: r.createdBy === null ? null : UserId.parse(r.createdBy),
    sourceKey: r.sourceKey,
    removedAt: r.removedAt,
    createdAt: r.createdAt,
  }));
}

/** Marks body mentions as removed at `now` (24 h cooldown tombstone). */
export async function tombstone(tx: WriteTx, ids: readonly MentionId[], now: Date): Promise<void> {
  if (ids.length === 0) return;
  await tx.orm.update(mentions).set({ removedAt: now }).where(inArray(mentions.id, [...ids]));
}

/** Clears `removed_at` on tombstoned body mentions re-added within the 24 h cooldown. */
export async function revive(tx: WriteTx, ids: readonly MentionId[]): Promise<void> {
  if (ids.length === 0) return;
  await tx.orm.update(mentions).set({ removedAt: null }).where(inArray(mentions.id, [...ids]));
}

/** Deletes mention rows by id. */
export async function deleteMentions(tx: WriteTx, ids: readonly MentionId[]): Promise<void> {
  if (ids.length === 0) return;
  await tx.orm.delete(mentions).where(inArray(mentions.id, [...ids]));
}

/** Lists existing mention `(id, userId)` pairs for a comment. */
export async function listCommentMentions(
  tx: WriteTx,
  opts: { workspaceId: WorkspaceId; commentId: CommentId },
): Promise<Array<{ id: MentionId; userId: UserId }>> {
  const rows = await tx.orm
    .select({ id: mentions.id, userId: mentions.userId })
    .from(mentions)
    .where(and(eq(mentions.workspaceId, opts.workspaceId), eq(mentions.commentId, opts.commentId)));
  return rows.map((r) => ({ id: MentionId.parse(r.id), userId: UserId.parse(r.userId) }));
}

/** Deletes all mention rows belonging to a comment. */
export async function deleteForComment(tx: WriteTx, opts: { workspaceId: WorkspaceId; commentId: CommentId }): Promise<void> {
  await tx.orm
    .delete(mentions)
    .where(and(eq(mentions.workspaceId, opts.workspaceId), eq(mentions.commentId, opts.commentId)));
}

/** Deletes body-mention tombstones older than `olderThan`. */
export async function purgeExpiredTombstones(tx: WriteTx, olderThan: Date): Promise<number> {
  const deleted = await tx.orm
    .delete(mentions)
    .where(and(isNotNull(mentions.removedAt), lt(mentions.removedAt, olderThan)))
    .returning({ id: mentions.id });
  return deleted.length;
}

/** Deletes all mention rows for missing pages in a workspace (orphan cleanup). */
export async function deleteMentionsForPages(tx: WriteTx, opts: { workspaceId: WorkspaceId; pageIds: readonly PageId[] }): Promise<void> {
  if (opts.pageIds.length === 0) return;
  await tx.orm
    .delete(mentions)
    .where(and(eq(mentions.workspaceId, opts.workspaceId), inArray(mentions.pageId, [...opts.pageIds])));
}

/** Keyset-paged distinct `(workspace_id, page_id)` pairs that still own mention rows, for orphan cleanup. */
export async function listMentionPageBatch(
  orm: NodePgDatabase,
  opts: { after: { workspaceId: WorkspaceId; pageId: PageId } | null; limit: number },
): Promise<{ workspaceId: WorkspaceId; pageId: PageId }[]> {
  const cursor = opts.after;
  const where =
    cursor === null
      ? undefined
      : or(
          gt(mentions.workspaceId, cursor.workspaceId),
          and(eq(mentions.workspaceId, cursor.workspaceId), gt(mentions.pageId, cursor.pageId)),
        );
  const rows = await orm
    .selectDistinct({ workspaceId: mentions.workspaceId, pageId: mentions.pageId })
    .from(mentions)
    .where(where)
    .orderBy(asc(mentions.workspaceId), asc(mentions.pageId))
    .limit(opts.limit);
  return rows.map((r) => ({ workspaceId: WorkspaceId.parse(r.workspaceId), pageId: PageId.parse(r.pageId) }));
}
