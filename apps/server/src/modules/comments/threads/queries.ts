import { and, asc, eq, gt, inArray, isNull, or } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import {
  BlockAnchor,
  CommentId,
  PageId,
  ThreadAnchor,
  ThreadId,
  UserId,
  WorkspaceId,
  parseCommentBody,
  type CommentBody,
} from "@tn/core/contracts";
import { quoteForDisplay } from "@tn/core/domain";
import type * as Y from "yjs";
import type { Db } from "../../../db/client.ts";
import type { WriteTx } from "../../../db/tx.ts";
import { getUsersByIds } from "../../identity/index.ts";
import { filterMemberIds } from "../../workspaces/index.ts";
import { blockQuotes } from "../anchors/block-quote.ts";
import { comments, commentThreads, mentions } from "../tables.ts";

export type DbRead = Pick<Db, "orm">;
export type Located = { workspaceId: WorkspaceId; pageId: PageId } | null;

export interface CommentForNotification {
  threadId: ThreadId;
  pageId: PageId;
  blockId: string | null;
  authorId: UserId;
  mentionedUserIds: UserId[];
  excerpt: string;
}

const EXCERPT_MAX = 200;

function bodyExcerpt(body: CommentBody, names: ReadonlyMap<UserId, string>): string {
  const raw = body.spans.map((s) => (s.type === "text" ? s.text : `@${names.get(s.userId) || "someone"}`)).join("");
  return raw.trim().slice(0, EXCERPT_MAX);
}

/** Display names of the mentioned users who are workspace members. */
async function mentionNames(db: DbRead, workspaceId: WorkspaceId, body: CommentBody): Promise<Map<UserId, string>> {
  const ids = body.spans.flatMap((s) => (s.type === "mention" ? [s.userId] : []));
  if (ids.length === 0) return new Map();
  const users = await getUsersByIds(db, await filterMemberIds(db, workspaceId, ids));
  return new Map(users.map((u) => [u.id, u.name]));
}

/** Id-only unscoped lookup (Scope rule): returns workspace and page ids only, never row content. */
export async function locateThread(db: DbRead, threadId: ThreadId): Promise<Located> {
  const [row] = await db.orm
    .select({ workspaceId: commentThreads.workspaceId, pageId: commentThreads.pageId })
    .from(commentThreads)
    .where(eq(commentThreads.id, threadId))
    .limit(1);
  if (row === undefined) return null;
  return { workspaceId: WorkspaceId.parse(row.workspaceId), pageId: PageId.parse(row.pageId) };
}

/** Id-only unscoped lookup (Scope rule): returns workspace and page ids only, never row content. */
export async function locateComment(db: DbRead, commentId: CommentId): Promise<Located> {
  const [row] = await db.orm
    .select({ workspaceId: commentThreads.workspaceId, pageId: commentThreads.pageId })
    .from(comments)
    .innerJoin(
      commentThreads,
      and(eq(commentThreads.workspaceId, comments.workspaceId), eq(commentThreads.id, comments.threadId)),
    )
    .where(eq(comments.id, commentId))
    .limit(1);
  if (row === undefined) return null;
  return { workspaceId: WorkspaceId.parse(row.workspaceId), pageId: PageId.parse(row.pageId) };
}

/** Returns comment details for notifications, or null when missing or soft-deleted. */
export async function getCommentForNotification(
  db: DbRead,
  opts: { workspaceId: WorkspaceId; commentId: CommentId },
): Promise<CommentForNotification | null> {
  const [row] = await db.orm
    .select({
      threadId: commentThreads.id,
      pageId: commentThreads.pageId,
      blockId: commentThreads.blockId,
      authorId: comments.authorId,
      body: comments.body,
      deletedAt: comments.deletedAt,
    })
    .from(comments)
    .innerJoin(
      commentThreads,
      and(eq(commentThreads.workspaceId, comments.workspaceId), eq(commentThreads.id, comments.threadId)),
    )
    .where(and(eq(comments.workspaceId, opts.workspaceId), eq(comments.id, opts.commentId)))
    .limit(1);
  if (row === undefined || row.deletedAt !== null || row.body === null) return null;

  const mentionRows = await db.orm
    .select({ userId: mentions.userId })
    .from(mentions)
    .where(and(eq(mentions.workspaceId, opts.workspaceId), eq(mentions.commentId, opts.commentId)));

  const parsedBody = parseCommentBody(row.body);
  return {
    threadId: ThreadId.parse(row.threadId),
    pageId: PageId.parse(row.pageId),
    blockId: row.blockId === null ? null : BlockAnchor.parse(row.blockId),
    authorId: UserId.parse(row.authorId),
    mentionedUserIds: mentionRows.map((m) => UserId.parse(m.userId)),
    excerpt: bodyExcerpt(parsedBody, await mentionNames(db, opts.workspaceId, parsedBody)),
  };
}

/** Ids of every comment on the page's threads, soft-deleted ones included. */
export async function listPageCommentIds(
  db: DbRead,
  opts: { workspaceId: WorkspaceId; pageId: PageId },
): Promise<string[]> {
  const rows = await db.orm
    .select({ id: comments.id })
    .from(comments)
    .innerJoin(
      commentThreads,
      and(eq(commentThreads.workspaceId, comments.workspaceId), eq(commentThreads.id, comments.threadId)),
    )
    .where(and(eq(commentThreads.workspaceId, opts.workspaceId), eq(commentThreads.pageId, opts.pageId)));
  return rows.map((r) => r.id);
}

/**
 * Display quote per comment on a range or block thread; page threads have none. A range quote is the stored one,
 * a block quote is read from the page body (`readDoc`, at most one call) and never stored. All ids must belong to
 * the page `readDoc` reads. An anchor this build cannot parse gets no quote.
 */
export async function listCommentQuotes(
  db: DbRead,
  opts: { workspaceId: WorkspaceId; commentIds: readonly string[]; readDoc: () => Promise<Y.Doc | null> },
): Promise<Map<string, string>> {
  if (opts.commentIds.length === 0) return new Map();
  const rows = await db.orm
    .select({ commentId: comments.id, anchor: commentThreads.anchor })
    .from(comments)
    .innerJoin(
      commentThreads,
      and(eq(commentThreads.workspaceId, comments.workspaceId), eq(commentThreads.id, comments.threadId)),
    )
    .where(and(eq(comments.workspaceId, opts.workspaceId), inArray(comments.id, [...opts.commentIds])));
  const anchored = rows.flatMap((row) => {
    const parsed = ThreadAnchor.safeParse(row.anchor);
    return parsed.success ? [{ commentId: row.commentId, anchor: parsed.data }] : [];
  });
  const doc = anchored.some((row) => row.anchor.kind === "block") ? await opts.readDoc() : null;
  const ofBlock = doc === null ? null : blockQuotes(doc);
  const quotes = new Map<string, string>();
  for (const { commentId, anchor } of anchored) {
    if (anchor.kind === "range") quotes.set(commentId, quoteForDisplay(anchor.quote).slice(0, 500));
    const blockQuote = anchor.kind === "block" ? (ofBlock?.(anchor.blockId) ?? null) : null;
    if (blockQuote !== null) quotes.set(commentId, blockQuote);
  }
  return quotes;
}

/** Everyone subscribed to the thread: its comment authors and the users @mentioned in its live comments. */
export async function listThreadParticipants(
  db: DbRead,
  opts: { workspaceId: WorkspaceId; threadId: ThreadId },
): Promise<UserId[]> {
  const rows = await db.orm
    .selectDistinct({ authorId: comments.authorId })
    .from(comments)
    .where(and(eq(comments.workspaceId, opts.workspaceId), eq(comments.threadId, opts.threadId)));
  const mentioned = await db.orm
    .selectDistinct({ userId: mentions.userId })
    .from(mentions)
    .innerJoin(comments, and(eq(comments.workspaceId, mentions.workspaceId), eq(comments.id, mentions.commentId)))
    .where(
      and(eq(comments.workspaceId, opts.workspaceId), eq(comments.threadId, opts.threadId), isNull(comments.deletedAt)),
    );
  return [...new Set([...rows.map((r) => r.authorId), ...mentioned.map((m) => m.userId)])].map((id) => UserId.parse(id));
}

export async function listPageParticipants(
  db: DbRead,
  opts: { workspaceId: WorkspaceId; pageId: PageId },
): Promise<UserId[]> {
  const rows = await db.orm
    .selectDistinct({ authorId: comments.authorId })
    .from(comments)
    .innerJoin(
      commentThreads,
      and(eq(commentThreads.workspaceId, comments.workspaceId), eq(commentThreads.id, comments.threadId)),
    )
    .where(and(eq(commentThreads.workspaceId, opts.workspaceId), eq(commentThreads.pageId, opts.pageId)));
  return rows.map((r) => UserId.parse(r.authorId));
}

export type ThreadPagePair = { workspaceId: WorkspaceId; pageId: PageId };

/** Keyset-paged distinct `(workspace_id, page_id)` pairs from `comment_threads` for orphan cleanup. */
export async function listThreadPageBatch(
  orm: NodePgDatabase,
  opts: { after: ThreadPagePair | null; limit: number },
): Promise<ThreadPagePair[]> {
  const cursor = opts.after;
  const where =
    cursor === null
      ? undefined
      : or(
          gt(commentThreads.workspaceId, cursor.workspaceId),
          and(eq(commentThreads.workspaceId, cursor.workspaceId), gt(commentThreads.pageId, cursor.pageId)),
        );
  const rows = await orm
    .selectDistinct({ workspaceId: commentThreads.workspaceId, pageId: commentThreads.pageId })
    .from(commentThreads)
    .where(where)
    .orderBy(asc(commentThreads.workspaceId), asc(commentThreads.pageId))
    .limit(opts.limit);
  return rows.map((r) => ({ workspaceId: WorkspaceId.parse(r.workspaceId), pageId: PageId.parse(r.pageId) }));
}

export async function deleteThreadsForPages(
  tx: WriteTx,
  opts: { workspaceId: WorkspaceId; pageIds: readonly PageId[] },
): Promise<number> {
  if (opts.pageIds.length === 0) return 0;
  const deleted = await tx.orm
    .delete(commentThreads)
    .where(and(eq(commentThreads.workspaceId, opts.workspaceId), inArray(commentThreads.pageId, [...opts.pageIds])))
    .returning({ id: commentThreads.id });
  return deleted.length;
}
