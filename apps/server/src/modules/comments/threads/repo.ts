import { and, asc, count, desc, eq, isNull, ne, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import {
  ActorKind,
  BlockAnchor,
  CommentId,
  PageId,
  TeamId,
  ThreadId,
  UserId,
  WorkspaceId,
  parseCommentBody,
  parseThreadAnchor,
  type Comment,
  type CommentBody,
  type Thread,
  type ThreadAnchor,
} from "@tn/core/contracts";
import type { Scoped, ScopedRead } from "../../../db/scoped.ts";
import { comments, commentThreads } from "../tables.ts";

type ThreadDbRow = typeof commentThreads.$inferSelect;
type CommentDbRow = typeof comments.$inferSelect;

export type LoadedComment = {
  comment: Comment;
  pageId: PageId;
  blockId: BlockAnchor | null;
};

function parseActorKind(raw: string): ActorKind {
  return ActorKind.parse(raw);
}

export function toCommentDto(row: CommentDbRow): Comment {
  return {
    id: CommentId.parse(row.id),
    threadId: ThreadId.parse(row.threadId),
    author: {
      kind: parseActorKind(row.actorKind),
      id: UserId.parse(row.authorId),
      clientId: row.actorClientId,
    },
    body: row.body === null ? null : parseCommentBody(row.body),
    createdAt: row.createdAt.toISOString(),
    editedAt: row.editedAt === null ? null : row.editedAt.toISOString(),
    deletedAt: row.deletedAt === null ? null : row.deletedAt.toISOString(),
    version: row.version,
  };
}

export function toThreadDto(row: ThreadDbRow, threadComments: Comment[]): Thread {
  return {
    id: ThreadId.parse(row.id),
    pageId: PageId.parse(row.pageId),
    blockId: row.blockId === null ? null : BlockAnchor.parse(row.blockId),
    anchor: parseThreadAnchor(row.anchor),
    createdBy: UserId.parse(row.createdBy),
    createdAt: row.createdAt.toISOString(),
    lastActivityAt: row.lastActivityAt.toISOString(),
    resolvedAt: row.resolvedAt === null ? null : row.resolvedAt.toISOString(),
    resolvedBy: row.resolvedBy === null ? null : UserId.parse(row.resolvedBy),
    version: row.version,
    comments: threadComments,
  };
}

type RangeAnchor = Extract<ThreadAnchor, { kind: "range" }>;

// The only place that derives the anchor columns, so `anchor`, `anchor_kind` and `block_id` cannot drift.
function anchorColumns(anchor: ThreadAnchor) {
  return { anchor, anchorKind: anchor.kind, blockId: anchor.kind === "page" ? null : anchor.blockId };
}

function legacyAnchor(blockId: BlockAnchor | null): ThreadAnchor {
  return blockId === null ? { v: 1, kind: "page" } : { v: 1, kind: "block", blockId };
}

async function loadComments(
  db: { orm: NodePgDatabase },
  workspaceId: WorkspaceId,
  threadId: ThreadId,
): Promise<Comment[]> {
  const rows = await db.orm
    .select()
    .from(comments)
    .where(and(eq(comments.workspaceId, workspaceId), eq(comments.threadId, threadId)))
    .orderBy(asc(comments.createdAt), asc(comments.id));
  return rows.map(toCommentDto);
}

export async function createThreadWithComment(
  s: Scoped,
  input: {
    threadId: ThreadId;
    commentId: CommentId;
    pageId: PageId;
    teamId: TeamId;
    blockId: BlockAnchor | null;
    /** Wins over `blockId`; without it `blockId` means a block thread, or a page thread when null. */
    anchor?: ThreadAnchor;
    authorId: UserId;
    actorKind: ActorKind;
    actorClientId: string | null;
    body: CommentBody;
    at: Date;
  },
): Promise<Thread> {
  const [thread] = await s.tx.orm
    .insert(commentThreads)
    .values({
      id: input.threadId,
      workspaceId: s.workspaceId,
      pageId: input.pageId,
      teamId: input.teamId,
      ...anchorColumns(input.anchor ?? legacyAnchor(input.blockId)),
      createdBy: input.authorId,
      createdAt: input.at,
      lastActivityAt: input.at,
    })
    .returning();
  if (thread === undefined) throw new Error("insert comment_threads returned no row");

  const [comment] = await s.tx.orm
    .insert(comments)
    .values({
      id: input.commentId,
      workspaceId: s.workspaceId,
      threadId: input.threadId,
      authorId: input.authorId,
      actorKind: input.actorKind,
      actorClientId: input.actorClientId,
      body: input.body,
      createdAt: input.at,
    })
    .returning();
  if (comment === undefined) throw new Error("insert comments returned no row");
  return toThreadDto(thread, [toCommentDto(comment)]);
}

export async function insertReply(
  s: Scoped,
  input: {
    commentId: CommentId;
    threadId: ThreadId;
    teamId: TeamId;
    authorId: UserId;
    actorKind: ActorKind;
    actorClientId: string | null;
    body: CommentBody;
    at: Date;
  },
): Promise<Comment> {
  await s.tx.orm
    .update(commentThreads)
    .set({ teamId: input.teamId, lastActivityAt: input.at })
    .where(and(eq(commentThreads.workspaceId, s.workspaceId), eq(commentThreads.id, input.threadId)));

  const [comment] = await s.tx.orm
    .insert(comments)
    .values({
      id: input.commentId,
      workspaceId: s.workspaceId,
      threadId: input.threadId,
      authorId: input.authorId,
      actorKind: input.actorKind,
      actorClientId: input.actorClientId,
      body: input.body,
      createdAt: input.at,
    })
    .returning();
  if (comment === undefined) throw new Error("insert reply returned no row");
  return toCommentDto(comment);
}

export async function updateCommentBody(
  s: Scoped,
  input: { commentId: CommentId; threadId: ThreadId; teamId: TeamId; body: CommentBody; editedAt: Date },
): Promise<Comment | null> {
  await s.tx.orm
    .update(commentThreads)
    .set({ teamId: input.teamId })
    .where(and(eq(commentThreads.workspaceId, s.workspaceId), eq(commentThreads.id, input.threadId)));

  const [updated] = await s.tx.orm
    .update(comments)
    .set({ body: input.body, editedAt: input.editedAt, version: sql`${comments.version} + 1` })
    .where(and(eq(comments.workspaceId, s.workspaceId), eq(comments.id, input.commentId), isNull(comments.deletedAt)))
    .returning();
  return updated === undefined ? null : toCommentDto(updated);
}

export async function softDeleteComment(
  s: Scoped,
  input: { commentId: CommentId; threadId: ThreadId; teamId: TeamId; deletedAt: Date },
): Promise<boolean> {
  await s.tx.orm
    .update(commentThreads)
    .set({ teamId: input.teamId })
    .where(and(eq(commentThreads.workspaceId, s.workspaceId), eq(commentThreads.id, input.threadId)));

  const updated = await s.tx.orm
    .update(comments)
    .set({ body: null, deletedAt: input.deletedAt, version: sql`${comments.version} + 1` })
    .where(and(eq(comments.workspaceId, s.workspaceId), eq(comments.id, input.commentId), isNull(comments.deletedAt)))
    .returning({ id: comments.id });
  return updated.length > 0;
}

export async function resolveThread(
  s: Scoped,
  input: { threadId: ThreadId; teamId: TeamId; resolved: boolean; userId: UserId; at: Date },
): Promise<Thread | null> {
  const [updated] = await s.tx.orm
    .update(commentThreads)
    .set({
      teamId: input.teamId,
      resolvedAt: input.resolved ? input.at : null,
      resolvedBy: input.resolved ? input.userId : null,
      version: sql`${commentThreads.version} + 1`,
    })
    .where(and(eq(commentThreads.workspaceId, s.workspaceId), eq(commentThreads.id, input.threadId)))
    .returning();
  if (updated === undefined) return null;

  return toThreadDto(updated, await loadComments(s.tx, s.workspaceId, input.threadId));
}

/**
 * Moves an open range thread's anchor. Null when the thread is no longer at `version`, is resolved or is not a
 * range. A heal is not activity: `lastActivityAt` stays.
 */
export async function updateThreadAnchor(
  s: Scoped,
  input: { threadId: ThreadId; teamId: TeamId; version: number; anchor: RangeAnchor },
): Promise<Thread | null> {
  const [updated] = await s.tx.orm
    .update(commentThreads)
    .set({ teamId: input.teamId, ...anchorColumns(input.anchor), version: sql`${commentThreads.version} + 1` })
    .where(
      and(
        eq(commentThreads.workspaceId, s.workspaceId),
        eq(commentThreads.id, input.threadId),
        eq(commentThreads.version, input.version),
        eq(commentThreads.anchorKind, "range"),
        isNull(commentThreads.resolvedAt),
      ),
    )
    .returning();
  if (updated === undefined) return null;
  return toThreadDto(updated, await loadComments(s.tx, s.workspaceId, input.threadId));
}

/**
 * Open inline (block or range) threads of a page, counted under a transaction-scoped per-page lock so that
 * concurrent creates serialise and a cap checked against the result is exact.
 */
export async function lockAndCountInlineThreads(s: Scoped, pageId: PageId): Promise<number> {
  await s.tx.orm.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`comment-inline-cap:${pageId}`}, 0))`);
  const [row] = await s.tx.orm
    .select({ total: count() })
    .from(commentThreads)
    .where(
      and(
        eq(commentThreads.workspaceId, s.workspaceId),
        eq(commentThreads.pageId, pageId),
        ne(commentThreads.anchorKind, "page"),
        isNull(commentThreads.resolvedAt),
      ),
    );
  return row?.total ?? 0;
}

export async function getThreadScoped(
  db: { orm: NodePgDatabase },
  workspaceId: WorkspaceId,
  threadId: ThreadId,
): Promise<Thread | null> {
  const [thread] = await db.orm
    .select()
    .from(commentThreads)
    .where(and(eq(commentThreads.workspaceId, workspaceId), eq(commentThreads.id, threadId)))
    .limit(1);
  if (thread === undefined) return null;

  return toThreadDto(thread, await loadComments(db, workspaceId, threadId));
}

export async function getCommentScoped(
  db: { orm: NodePgDatabase },
  workspaceId: WorkspaceId,
  commentId: CommentId,
): Promise<LoadedComment | null> {
  const [row] = await db.orm
    .select({ comment: comments, pageId: commentThreads.pageId, blockId: commentThreads.blockId })
    .from(comments)
    .innerJoin(
      commentThreads,
      and(eq(commentThreads.workspaceId, comments.workspaceId), eq(commentThreads.id, comments.threadId)),
    )
    .where(and(eq(comments.workspaceId, workspaceId), eq(comments.id, commentId)))
    .limit(1);
  if (row === undefined) return null;
  return {
    comment: toCommentDto(row.comment),
    pageId: PageId.parse(row.pageId),
    blockId: row.blockId === null ? null : BlockAnchor.parse(row.blockId),
  };
}

export async function listThreadsByPage(
  r: ScopedRead,
  opts: { pageId: PageId; includeResolved: boolean },
): Promise<Thread[]> {
  const where = opts.includeResolved
    ? and(eq(commentThreads.workspaceId, r.workspaceId), eq(commentThreads.pageId, opts.pageId))
    : and(
        eq(commentThreads.workspaceId, r.workspaceId),
        eq(commentThreads.pageId, opts.pageId),
        isNull(commentThreads.resolvedAt),
      );
  const threadRows = await r.orm
    .select()
    .from(commentThreads)
    .where(where)
    .orderBy(desc(commentThreads.lastActivityAt), asc(commentThreads.id));
  if (threadRows.length === 0) return [];

  const commentRows = await r.orm
    .select({ comment: comments })
    .from(comments)
    .innerJoin(
      commentThreads,
      and(eq(commentThreads.workspaceId, comments.workspaceId), eq(commentThreads.id, comments.threadId)),
    )
    .where(where)
    .orderBy(asc(comments.createdAt), asc(comments.id));

  const byThread = new Map<string, Comment[]>();
  for (const { comment } of commentRows) {
    const list = byThread.get(comment.threadId) ?? [];
    list.push(toCommentDto(comment));
    byThread.set(comment.threadId, list);
  }
  return threadRows.map((t) => toThreadDto(t, byThread.get(t.id) ?? []));
}
