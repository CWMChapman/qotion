import { and, eq, inArray, isNull } from "drizzle-orm";
import { BlockAnchor, CommentId, MentionId, PageId, ThreadId, UserId, type WorkspaceId } from "@tn/core/contracts";
import type { Db } from "../../../db/client.ts";
import { commentThreads, comments, mentions } from "../tables.ts";

export interface MentionForNotification {
  id: MentionId;
  pageId: PageId;
  userId: UserId;
  createdBy: UserId | null;
  commentId: CommentId | null;
  threadId: ThreadId | null;
  blockId: BlockAnchor | null;
}

const BODY_SOURCE_PREFIX = "body:";

/** Body mentions carry their block in `source_key` (`body:<blockId>`); comment mentions take the thread's block. */
function blockFor(sourceKey: string, threadBlockId: string | null): BlockAnchor | null {
  const raw = sourceKey.startsWith(BODY_SOURCE_PREFIX) ? sourceKey.slice(BODY_SOURCE_PREFIX.length) : threadBlockId;
  const parsed = BlockAnchor.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/**
 * Live mentions for fan-out: not tombstoned (`removed_at`), and a comment source that is not deleted.
 * Ids only; display text is resolved later at read time.
 */
export async function getMentionsForNotification(
  db: Pick<Db, "orm">,
  opts: { workspaceId: WorkspaceId; mentionIds: readonly MentionId[] },
): Promise<MentionForNotification[]> {
  if (opts.mentionIds.length === 0) return [];
  const rows = await db.orm
    .select({
      id: mentions.id,
      pageId: mentions.pageId,
      userId: mentions.userId,
      createdBy: mentions.createdBy,
      sourceKey: mentions.sourceKey,
      commentId: mentions.commentId,
      threadId: comments.threadId,
      threadBlockId: commentThreads.blockId,
    })
    .from(mentions)
    .leftJoin(
      comments,
      and(eq(comments.workspaceId, mentions.workspaceId), eq(comments.id, mentions.commentId)),
    )
    .leftJoin(
      commentThreads,
      and(eq(commentThreads.workspaceId, comments.workspaceId), eq(commentThreads.id, comments.threadId)),
    )
    .where(
      and(
        eq(mentions.workspaceId, opts.workspaceId),
        inArray(mentions.id, [...opts.mentionIds]),
        isNull(mentions.removedAt),
        isNull(comments.deletedAt),
      ),
    );
  return rows.map((r) => ({
    id: MentionId.parse(r.id),
    pageId: PageId.parse(r.pageId),
    userId: UserId.parse(r.userId),
    createdBy: r.createdBy === null ? null : UserId.parse(r.createdBy),
    commentId: r.commentId === null ? null : CommentId.parse(r.commentId),
    threadId: r.threadId === null || r.threadId === undefined ? null : ThreadId.parse(r.threadId),
    blockId: blockFor(r.sourceKey, r.threadBlockId),
  }));
}
