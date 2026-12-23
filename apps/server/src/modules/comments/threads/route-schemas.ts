import {
  CommentIdParam,
  CommentResponse,
  CreateReplyRequest,
  CreateThreadRequest,
  EmptyBody,
  HealAnchorsRequest,
  HealAnchorsResponse,
  ListThreadsQuery,
  ResolveThreadRequest,
  ThreadIdParam,
  ThreadResponse,
  ThreadsResponse,
  UpdateCommentRequest,
} from "@tn/core/contracts";
import { routeSchema } from "../../../http/route-doc.ts";

const USER_ID = "01950000-0000-7000-8000-000000000001";
const PAGE_ID = "01950000-0000-7000-8000-000000000030";
const THREAD_ID = "01950000-0000-7000-8000-000000000a01";
const COMMENT_ID = "01950000-0000-7000-8000-000000000a02";
const AT = "2026-12-09T11:00:00.000Z";

const COMMENT = {
  id: COMMENT_ID,
  threadId: THREAD_ID,
  author: { kind: "user" as const, id: USER_ID, name: "Ada", clientId: null },
  body: { v: 1 as const, spans: [{ type: "text" as const, text: "Looks good to me" }] },
  createdAt: AT,
  editedAt: null,
  deletedAt: null,
  version: 1,
};

const THREAD = {
  id: THREAD_ID,
  pageId: PAGE_ID,
  blockId: null,
  anchor: { v: 1 as const, kind: "page" as const },
  createdBy: USER_ID,
  createdAt: AT,
  lastActivityAt: AT,
  resolvedAt: null,
  resolvedBy: null,
  version: 1,
  comments: [COMMENT],
};

export const commentRouteSchemas = {
  listThreads: routeSchema({
    operationId: "listCommentThreads",
    summary: "List comment threads on a page",
    description:
      "Returns the comment threads of a page, most recent activity first, optionally including resolved threads. " +
      "A trashed page can still be read. A page in another workspace or a private team the caller is not in answers 404.",
    tags: ["comments"],
    auth: "session",
    querystring: ListThreadsQuery,
    response: {
      status: 200,
      schema: ThreadsResponse,
      description: "The page's comment threads",
      example: { threads: [THREAD] },
    },
    errors: ["NOT_FOUND"],
  }),
  createThread: routeSchema({
    operationId: "createCommentThread",
    summary: "Start a comment thread",
    description:
      "Creates a new thread and its first comment on a page, a block or a text range. A range is checked against the page body. " +
      "Non-reader mention spans are rewritten to @unknown. " +
      "Send X-TN-Mutation-Id to make retries idempotent.",
    tags: ["comments"],
    auth: "session",
    body: CreateThreadRequest,
    response: {
      status: 201,
      schema: ThreadResponse,
      description: "The created thread",
      example: { thread: THREAD },
    },
    errors: [
      "NOT_FOUND",
      "FORBIDDEN",
      "IDEMPOTENCY_CONFLICT",
      "PAGE_TRASHED",
      "ANCHOR_QUOTE_MISMATCH",
      "ANCHOR_NOT_SYNCED",
      "ANCHOR_TEXT_GONE",
      "LIMIT_EXCEEDED",
    ],
  }),
  healAnchors: routeSchema({
    operationId: "healCommentAnchors",
    summary: "Repair the text anchors of comment threads",
    description:
      "Moves the anchors of up to 100 range threads of one page whose text moved. Each item is checked against the " +
      "page body and answered on its own as healed, stale or rejected; a thread of another page is rejected as NOT_FOUND.",
    tags: ["comments"],
    auth: "session",
    body: HealAnchorsRequest,
    response: {
      status: 200,
      schema: HealAnchorsResponse,
      description: "One result per item",
      example: { results: [{ threadId: THREAD_ID, status: "rejected" as const, code: "NOT_FOUND" }] },
    },
    errors: ["NOT_FOUND", "FORBIDDEN", "IDEMPOTENCY_CONFLICT", "PAGE_TRASHED"],
  }),
  createReply: routeSchema({
    operationId: "createCommentReply",
    summary: "Reply in a comment thread",
    description:
      "Adds a reply to an existing comment thread. Non-reader mention spans are rewritten to @unknown. " +
      "Send X-TN-Mutation-Id to make retries idempotent.",
    tags: ["comments"],
    auth: "session",
    params: ThreadIdParam,
    body: CreateReplyRequest,
    response: {
      status: 201,
      schema: CommentResponse,
      description: "The created reply",
      example: { comment: COMMENT },
    },
    errors: ["NOT_FOUND", "FORBIDDEN", "IDEMPOTENCY_CONFLICT", "PAGE_TRASHED"],
  }),
  resolveThread: routeSchema({
    operationId: "resolveCommentThread",
    summary: "Resolve or reopen a comment thread",
    description:
      "Marks a comment thread as resolved or reopens it, bumping the thread version. " +
      "Send X-TN-Mutation-Id to make retries idempotent.",
    tags: ["comments"],
    auth: "session",
    params: ThreadIdParam,
    body: ResolveThreadRequest,
    response: {
      status: 200,
      schema: ThreadResponse,
      description: "The updated thread",
      example: { thread: { ...THREAD, resolvedAt: AT, resolvedBy: USER_ID, version: 2 } },
    },
    errors: ["NOT_FOUND", "FORBIDDEN", "IDEMPOTENCY_CONFLICT", "PAGE_TRASHED"],
  }),
  updateComment: routeSchema({
    operationId: "updateComment",
    summary: "Edit a comment",
    description:
      "Replaces the body of your own comment. Non-reader mention spans are rewritten to @unknown. " +
      "Requires page.read and authorship (403 for readable non-author).",
    tags: ["comments"],
    auth: "session",
    params: CommentIdParam,
    body: UpdateCommentRequest,
    response: {
      status: 200,
      schema: CommentResponse,
      description: "The updated comment",
      example: { comment: { ...COMMENT, editedAt: AT, version: 2 } },
    },
    errors: ["NOT_FOUND", "FORBIDDEN", "IDEMPOTENCY_CONFLICT", "PAGE_TRASHED"],
  }),
  deleteComment: routeSchema({
    operationId: "deleteComment",
    summary: "Delete a comment",
    description:
      "Soft-deletes a comment by clearing its body and deleting its mentions while keeping its thread slot. " +
      "Requires page.read and authorship or workspace admin/owner role.",
    tags: ["comments"],
    auth: "session",
    method: "DELETE",
    params: CommentIdParam,
    body: EmptyBody,
    response: {
      status: 204,
      description: "The comment was deleted",
    },
    errors: ["NOT_FOUND", "FORBIDDEN", "IDEMPOTENCY_CONFLICT", "PAGE_TRASHED"],
  }),
};
