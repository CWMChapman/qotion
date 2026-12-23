import {
  ACCOUNT_HEADER,
  MUTATION_HEADER,
  USER_HEADER,
  type BlockAnchor,
  type CommentBody,
  type CommentId,
  CommentResponse,
  type HealAnchorItem,
  HealAnchorsResponse,
  MentionableResponse,
  type PageId,
  ThreadResponse,
  ThreadsResponse,
  type ThreadAnchorInput,
  type ThreadId,
} from "@tn/core/contracts";
import { z } from "zod";
import { ApiError, api, requireOnline } from "../../common/api/index.ts";
import type { CommentsContext } from "./types.ts";

export interface CommentsApi {
  list(ctx: CommentsContext): Promise<ThreadsResponse>;
  createThread(
    ctx: CommentsContext,
    input: { blockId?: BlockAnchor; anchor?: ThreadAnchorInput; body: CommentBody },
    cmid: string,
  ): Promise<ThreadResponse>;
  /** At most HEAL_ANCHORS_MAX items; the server answers per item. */
  healAnchors(ctx: CommentsContext, heals: readonly HealAnchorItem[], cmid: string): Promise<HealAnchorsResponse>;
  reply(ctx: CommentsContext, input: { threadId: ThreadId; body: CommentBody }, cmid: string): Promise<CommentResponse>;
  edit(ctx: CommentsContext, input: { commentId: CommentId; body: CommentBody }, cmid: string): Promise<CommentResponse>;
  remove(ctx: CommentsContext, commentId: CommentId, cmid: string): Promise<void>;
  /** Like `remove`, but the request survives a reload or tab close. */
  removeKeepalive?(ctx: CommentsContext, commentId: CommentId, cmid: string): Promise<void>;
  resolve(ctx: CommentsContext, input: { threadId: ThreadId; resolved: boolean }, cmid: string): Promise<ThreadResponse>;
  mentionable(ctx: CommentsContext, pageId: PageId, q: string): Promise<MentionableResponse>;
}

/** One write request: who, which mutation id, and the HTTP operation. */
interface WriteOp {
  ctx: CommentsContext;
  cmid: string;
  kind: string;
  method: "POST" | "PATCH" | "DELETE";
  path: string;
  body: unknown;
}

const EmptyResponse = z.undefined();
const BASE = "/api/v1/comments";

function write<T>(op: WriteOp, schema: { parse(data: unknown): T }): Promise<T> {
  return requireOnline(
    api().gateway.mutate(
      { kind: op.kind, method: op.method, path: op.path, body: op.body, account: op.ctx.account, userId: op.ctx.userId, clientMutationId: op.cmid },
      schema,
    ),
  );
}

export const commentsApi: CommentsApi & Required<Pick<CommentsApi, "removeKeepalive">> = {
  list: (ctx) =>
    api().client.get(`${BASE}?${new URLSearchParams({ pageId: ctx.pageId, includeResolved: "true" }).toString()}`, ThreadsResponse, {
      account: ctx.account,
    }),

  createThread: (ctx, input, cmid) =>
    write({ ctx, cmid, kind: "comment.createThread", method: "POST", path: `${BASE}/threads`, body: { pageId: ctx.pageId, ...input } }, ThreadResponse),

  healAnchors: (ctx, heals, cmid) =>
    write({ ctx, cmid, kind: "comment.healAnchors", method: "POST", path: `${BASE}/anchors/heal`, body: { pageId: ctx.pageId, heals } }, HealAnchorsResponse),

  reply: (ctx, input, cmid) =>
    write({ ctx, cmid, kind: "comment.reply", method: "POST", path: `${BASE}/threads/${input.threadId}/replies`, body: { body: input.body } }, CommentResponse),

  edit: (ctx, input, cmid) =>
    write({ ctx, cmid, kind: "comment.edit", method: "PATCH", path: `${BASE}/${input.commentId}`, body: { body: input.body } }, CommentResponse),

  remove: (ctx, commentId, cmid) =>
    write({ ctx, cmid, kind: "comment.delete", method: "DELETE", path: `${BASE}/${commentId}`, body: {} }, EmptyResponse).then(() => undefined),

  removeKeepalive: async (ctx, commentId, cmid) => {
    const res = await globalThis.fetch(`${BASE}/${commentId}`, {
      method: "DELETE",
      keepalive: true,
      credentials: "same-origin",
      headers: {
        "content-type": "application/json",
        [ACCOUNT_HEADER]: String(ctx.account),
        [USER_HEADER]: ctx.userId,
        [MUTATION_HEADER]: cmid,
      },
      body: "{}",
    });
    if (!res.ok) throw new ApiError("HTTP_ERROR", `HTTP ${res.status}`, { status: res.status });
  },

  resolve: (ctx, input, cmid) =>
    write({ ctx, cmid, kind: "comment.resolve", method: "POST", path: `${BASE}/threads/${input.threadId}/resolve`, body: { resolved: input.resolved } }, ThreadResponse),

  mentionable: (ctx, pageId, q) =>
    api().client.get(`${BASE}/mentionable?${new URLSearchParams({ pageId, q }).toString()}`, MentionableResponse, {
      account: ctx.account,
    }),
};
