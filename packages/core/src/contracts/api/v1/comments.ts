import { z } from "zod";
import { CommentId, PageId, ThreadId, UserId } from "../../ids.ts";
import { Instant } from "../../stored/date.ts";
import { BlockAnchor, CommentBody } from "../../stored/comment-body.ts";
import { ThreadAnchorInput, ThreadAnchorOut, YRelPos } from "../../stored/comment-anchor.ts";
import { ActorKind } from "../../stored/tenancy.ts";
import { BODY_EXAMPLE, EX, REL_POS_EXAMPLE, THREAD_EXAMPLE } from "./comments-examples.ts";

export const MENTIONABLE_MAX = 20;
export const HEAL_ANCHORS_MAX = 100;

// Path and query schemas are inlined into the OpenAPI spec (no registry id), like the other params.
export const ThreadIdParam = z
  .object({ threadId: ThreadId.meta({ description: "Id of the comment thread" }) })
  .meta({ description: "Path parameter: a comment thread id", examples: [{ threadId: EX.thread }] });
export type ThreadIdParam = z.infer<typeof ThreadIdParam>;

export const CommentIdParam = z
  .object({ commentId: CommentId.meta({ description: "Id of the comment" }) })
  .meta({ description: "Path parameter: a comment id", examples: [{ commentId: EX.comment }] });
export type CommentIdParam = z.infer<typeof CommentIdParam>;

export const ListThreadsQuery = z
  .object({
    pageId: PageId.meta({ description: "The page whose comment threads to list" }),
    includeResolved: z.stringbool().optional().meta({ description: "Include resolved threads (default false)" }),
  })
  .meta({ description: "Query of the thread list of a page", examples: [{ pageId: EX.page, includeResolved: true }] });
export type ListThreadsQuery = z.infer<typeof ListThreadsQuery>;

export const MentionableQuery = z
  .object({
    pageId: PageId.meta({ description: "The page the comment is on; only its readers are suggested" }),
    q: z.string().min(1).max(64).meta({ description: "Name prefix or fragment to match, 1 to 64 characters" }),
  })
  .meta({ description: "Query of the @mention suggestions for a page", examples: [{ pageId: EX.page, q: "ad" }] });
export type MentionableQuery = z.infer<typeof MentionableQuery>;

export const CommentAuthor = z
  .object({
    kind: ActorKind.meta({ description: "`user` wrote it directly, `agent` wrote it through a connected client" }),
    id: UserId.meta({ description: "The user the author is, or the agent acts for" }),
    name: z.string().nullable().optional().meta({ description: "Display name of the author user when known" }),
    clientId: z.string().max(128).nullable().meta({ description: "The connected client for an agent, else null" }),
  })
  .meta({
    id: "CommentAuthor",
    description: "Who wrote a comment",
    examples: [{ kind: "user", id: EX.user, name: "Ada", clientId: null }],
  });
export type CommentAuthor = z.infer<typeof CommentAuthor>;

export const Comment = z
  .object({
    id: CommentId,
    threadId: ThreadId,
    author: CommentAuthor,
    body: CommentBody.nullable().meta({ description: "The comment text; null exactly when `deletedAt` is set" }),
    createdAt: Instant,
    editedAt: Instant.nullable(),
    deletedAt: Instant.nullable(),
    version: z.number().int().min(0),
  })
  .meta({
    id: "Comment",
    description: "One comment of a thread; a deleted comment keeps its place but loses its text (`body` is null)",
    examples: [
      {
        id: EX.comment,
        threadId: EX.thread,
        author: { kind: "user", id: EX.user, clientId: null },
        body: BODY_EXAMPLE,
        createdAt: EX.at,
        editedAt: null,
        deletedAt: null,
        version: 1,
      },
    ],
  });
export type Comment = z.infer<typeof Comment>;

export const Thread = z
  .object({
    id: ThreadId,
    pageId: PageId,
    blockId: BlockAnchor.nullable().meta({ description: "The block the thread is on; null for a page-level thread" }),
    // The defaults apply on parse only (a newer client against an older server); the server must send both.
    anchor: ThreadAnchorOut.default({ v: 1, kind: "unknown" }).meta({ description: "Where the thread hangs" }),
    createdBy: UserId,
    createdAt: Instant,
    lastActivityAt: Instant.default("1970-01-01T00:00:00.000Z").meta({ description: "When the last comment was added" }),
    resolvedAt: Instant.nullable(),
    resolvedBy: UserId.nullable(),
    version: z.number().int().min(0),
    comments: z.array(Comment),
  })
  .meta({
    id: "Thread",
    description: "A comment thread on a page or one of its blocks, with its comments oldest first",
    examples: [THREAD_EXAMPLE],
  });
export type Thread = z.infer<typeof Thread>;

export const ThreadsResponse = z
  .object({ threads: z.array(Thread) })
  .meta({ id: "ThreadsResponse", description: "The comment threads of a page", examples: [{ threads: [] }] });
export type ThreadsResponse = z.infer<typeof ThreadsResponse>;

export const ThreadResponse = z
  .object({ thread: Thread })
  .meta({ id: "ThreadResponse", description: "One comment thread", examples: [{ thread: THREAD_EXAMPLE }] });
export type ThreadResponse = z.infer<typeof ThreadResponse>;

export const CommentResponse = z
  .object({ comment: Comment })
  .meta({
    id: "CommentResponse",
    description: "One comment",
    examples: [
      {
        comment: {
          id: EX.comment,
          threadId: EX.thread,
          author: { kind: "user", id: EX.user, clientId: null },
          body: BODY_EXAMPLE,
          createdAt: EX.at,
          editedAt: null,
          deletedAt: null,
          version: 1,
        },
      },
    ],
  });
export type CommentResponse = z.infer<typeof CommentResponse>;

export const CreateThreadRequest = z
  .strictObject({
    pageId: PageId,
    blockId: BlockAnchor.optional().meta({ description: "Anchor the thread to this block; omit for a page-level thread" }),
    anchor: ThreadAnchorInput.optional().meta({ description: "Where the thread hangs; wins over the legacy `blockId`" }),
    body: CommentBody,
  })
  .meta({
    id: "CreateThreadRequest",
    description: "Start a comment thread on a page or one of its blocks",
    examples: [{ pageId: EX.page, blockId: "block-1", body: BODY_EXAMPLE }],
  });
export type CreateThreadRequest = z.infer<typeof CreateThreadRequest>;

export const HealAnchorItem = z
  .strictObject({
    threadId: ThreadId,
    version: z.number().int().min(0).meta({ description: "The thread version the client computed the new anchor from" }),
    start: YRelPos,
    end: YRelPos,
  })
  .meta({
    id: "HealAnchorItem",
    description: "A new position for one range thread whose text moved",
    examples: [{ threadId: EX.thread, version: 0, start: REL_POS_EXAMPLE, end: REL_POS_EXAMPLE }],
  });
export type HealAnchorItem = z.infer<typeof HealAnchorItem>;

const HEAL_ITEM_EXAMPLE = { threadId: EX.thread, version: 0, start: REL_POS_EXAMPLE, end: REL_POS_EXAMPLE };

export const HealAnchorsRequest = z
  .strictObject({
    pageId: PageId,
    heals: z
      .array(HealAnchorItem)
      .min(1)
      .max(HEAL_ANCHORS_MAX)
      .refine((items) => new Set(items.map((i) => i.threadId)).size === items.length, { message: "Each thread may appear once" }),
  })
  .meta({
    id: "HealAnchorsRequest",
    description: "Move the anchors of range threads of one page, at most 100 per call",
    examples: [{ pageId: EX.page, heals: [HEAL_ITEM_EXAMPLE] }],
  });
export type HealAnchorsRequest = z.infer<typeof HealAnchorsRequest>;

export const HealAnchorResult = z
  .object({
    threadId: ThreadId,
    status: z.enum(["healed", "stale", "rejected"]),
    thread: Thread.optional().meta({ description: "The current thread; only for `healed` and `stale`" }),
    code: z.string().max(64).optional().meta({ description: "An error code, for `rejected`" }),
    details: z
      .object({ reason: z.string().max(64).optional() })
      .optional()
      .meta({ description: "For ANCHOR_HEAL_REFUSED: healthy, not_broken, no_match, ambiguous, outside or wrong_target" }),
  })
  .meta({
    id: "HealAnchorResult",
    description: "What happened to one heal item",
    examples: [{ threadId: EX.thread, status: "rejected", code: "ANCHOR_HEAL_REFUSED", details: { reason: "healthy" } }],
  });
export type HealAnchorResult = z.infer<typeof HealAnchorResult>;

export const HealAnchorsResponse = z
  .object({ results: z.array(HealAnchorResult) })
  .meta({ id: "HealAnchorsResponse", description: "One result per heal item", examples: [{ results: [] }] });
export type HealAnchorsResponse = z.infer<typeof HealAnchorsResponse>;

export const CreateReplyRequest = z
  .strictObject({ body: CommentBody })
  .meta({ id: "CreateReplyRequest", description: "Reply in an existing thread", examples: [{ body: BODY_EXAMPLE }] });
export type CreateReplyRequest = z.infer<typeof CreateReplyRequest>;

export const ResolveThreadRequest = z
  .strictObject({ resolved: z.boolean().meta({ description: "true resolves the thread, false reopens it" }) })
  .meta({ id: "ResolveThreadRequest", description: "Resolve or reopen a thread", examples: [{ resolved: true }] });
export type ResolveThreadRequest = z.infer<typeof ResolveThreadRequest>;

export const UpdateCommentRequest = z
  .strictObject({ body: CommentBody })
  .meta({ id: "UpdateCommentRequest", description: "Replace the text of your own comment", examples: [{ body: BODY_EXAMPLE }] });
export type UpdateCommentRequest = z.infer<typeof UpdateCommentRequest>;

export const MentionableUser = z
  .object({ id: UserId, name: z.string().max(200), image: z.string().max(2_048).nullable() })
  .meta({
    id: "MentionableUser",
    description: "A workspace member who can read the page and may be @mentioned",
    examples: [{ id: EX.user, name: "Ada Lovelace", image: null }],
  });
export type MentionableUser = z.infer<typeof MentionableUser>;

export const MentionableResponse = z
  .object({ users: z.array(MentionableUser).max(MENTIONABLE_MAX) })
  .meta({
    id: "MentionableResponse",
    description: "Up to 20 page readers matching the query",
    examples: [{ users: [{ id: EX.user, name: "Ada Lovelace", image: null }] }],
  });
export type MentionableResponse = z.infer<typeof MentionableResponse>;
