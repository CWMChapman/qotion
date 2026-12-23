import {
  CommentId,
  ThreadId,
  storedCommentCreated,
  storedCommentUpdated,
  type CommentResponse,
  type CreateReplyRequest,
  type CreateThreadRequest,
  type ListThreadsQuery,
  type ResolveThreadRequest,
  type ThreadResponse,
  type ThreadsResponse,
  type UpdateCommentRequest,
} from "@tn/core/contracts";
import { AppError } from "../../../errors.ts";
import { op } from "../../workspaces/index.ts";
import { deleteForComment, deleteMentions, listCommentMentions } from "../mentions/repo.ts";
import { createThreadOp, importedDiff } from "./create-op.ts";
import { healAnchorsOp } from "./heal-op.ts";
import {
  canMutateCommentLocal,
  createCommentSupport,
  teamIdFromFacts,
  userActor,
  type CommentSupport,
  type CommentsServiceDeps,
} from "./op-support.ts";
import {
  getCommentScoped,
  getThreadScoped,
  insertReply,
  listThreadsByPage,
  resolveThread,
  softDeleteComment,
  updateCommentBody,
} from "./repo.ts";

export type { CommentsServiceDeps } from "./op-support.ts";
export type { CreateThreadInput } from "./create-op.ts";
export type ReplyInput = CreateReplyRequest & {
  threadId: ThreadId;
  expectedPageId?: CreateThreadRequest["pageId"];
  /** Internal (the importer): notifies nobody. */
  silent?: boolean;
};
export type ResolveInput = ResolveThreadRequest & { threadId: ThreadId };
export type UpdateCommentInput = UpdateCommentRequest & { commentId: CommentId };
export type DeleteCommentInput = { commentId: CommentId };

function listThreadsOp(sup: CommentSupport) {
  return op(
    "comment.read",
    (ctx, input: ListThreadsQuery) => sup.readPageFacts(ctx, input.pageId),
    async (ctx, input): Promise<ThreadsResponse> => {
      const threads = await listThreadsByPage(sup.read(ctx), {
        pageId: input.pageId,
        includeResolved: input.includeResolved ?? false,
      });
      return { threads: await sup.hydrateThreads(sup.deps.db, threads) };
    },
  );
}

/** The write-side page check alone, for callers that do costly work before the write (MCP `quote_text`). */
function assertCanCommentOp(sup: CommentSupport) {
  return op(
    "comment.create",
    (ctx, input: { pageId: CreateThreadRequest["pageId"] }) => sup.pageFacts(ctx, input.pageId),
    async (): Promise<void> => undefined,
  );
}

function replyOp(sup: CommentSupport) {
  return op(
    "comment.create",
    (ctx, input: ReplyInput) => sup.threadFacts(ctx, input.threadId, input.expectedPageId),
    async (ctx, input, facts): Promise<CommentResponse> => {
      const actor = userActor(ctx);
      const teamId = teamIdFromFacts(facts);
      const { body, readerIds } = await sup.sanitizeMentions(ctx, teamId, input.body);
      return sup.writeComment(ctx, { teamId }, {
        intent: { verb: "comment.created", targetType: "comment" },
        run: async (tx, s) => {
          const existing = await getThreadScoped({ orm: tx.orm }, s.workspaceId, input.threadId);
          if (existing === null) throw new AppError("NOT_FOUND");
          const commentId = CommentId.parse(sup.deps.newId());
          const comment = await insertReply(s, {
            commentId,
            threadId: input.threadId,
            teamId,
            authorId: actor.userId,
            actorKind: actor.kind,
            actorClientId: actor.kind === "agent" ? actor.clientId : null,
            body,
            at: ctx.now,
          });
          await sup.insertAndEmitMentions(tx, ctx, { pageId: existing.pageId, commentId, userIds: readerIds });
          const { pageId, blockId, anchor } = existing;
          const event = storedCommentCreated({ teamId, pageId, threadId: input.threadId, commentId, blockId, anchorKind: anchor.kind });
          const hydrated = await sup.hydrateComment({ orm: tx.orm }, comment);
          const activity = { verb: "comment.created", targetType: "comment", targetId: commentId, teamId, event, ...importedDiff(input.silent) };
          return { result: { comment: hydrated }, activity };
        },
        replay: async (tx, s, prior) => {
          const loaded = await getCommentScoped({ orm: tx.orm }, s.workspaceId, CommentId.parse(prior.targetId));
          if (loaded === null) throw new AppError("NOT_FOUND");
          return { comment: await sup.hydrateComment({ orm: tx.orm }, loaded.comment) };
        },
      });
    },
  );
}

function resolveThreadOp(sup: CommentSupport) {
  return op(
    "comment.resolve",
    (ctx, input: ResolveInput) => sup.threadFacts(ctx, input.threadId),
    async (ctx, input, facts): Promise<ThreadResponse> => {
      const actor = userActor(ctx);
      const teamId = teamIdFromFacts(facts);
      const verb = input.resolved ? "thread.resolved" : "thread.reopened";
      const change = input.resolved ? "resolved" : "reopened";
      return sup.writeComment(ctx, { teamId }, {
        intent: { verb, targetType: "thread", targetId: input.threadId },
        run: async (tx, s) => {
          const thread = await resolveThread(s, { threadId: input.threadId, teamId, resolved: input.resolved, userId: actor.userId, at: ctx.now });
          if (thread === null) throw new AppError("NOT_FOUND");
          const event = storedCommentUpdated({ teamId, pageId: thread.pageId, threadId: thread.id, commentId: null, change });
          const hydrated = await sup.hydrateThread({ orm: tx.orm }, thread);
          return { result: { thread: hydrated }, activity: { verb, targetType: "thread", targetId: thread.id, teamId, event } };
        },
        replay: async (tx, s) => {
          const thread = await getThreadScoped({ orm: tx.orm }, s.workspaceId, input.threadId);
          if (thread === null) throw new AppError("NOT_FOUND");
          return { thread: await sup.hydrateThread({ orm: tx.orm }, thread) };
        },
      });
    },
  );
}

function updateCommentOp(sup: CommentSupport) {
  return op(
    "comment.update",
    (ctx, input: UpdateCommentInput) => sup.commentFacts(ctx, input.commentId),
    async (ctx, input, facts): Promise<CommentResponse> => {
      const actor = userActor(ctx);
      const loaded = await getCommentScoped(sup.deps.db, ctx.workspaceId, input.commentId);
      if (loaded === null) throw new AppError("NOT_FOUND");
      if (!canMutateCommentLocal(actor, "comment.update", { facts, authorId: loaded.comment.author.id })) {
        throw new AppError("FORBIDDEN");
      }
      if (loaded.comment.deletedAt !== null) throw new AppError("NOT_FOUND");
      const teamId = teamIdFromFacts(facts);
      const { body, readerIds } = await sup.sanitizeMentions(ctx, teamId, input.body);
      return sup.writeComment(ctx, { teamId }, {
        intent: { verb: "comment.edited", targetType: "comment", targetId: input.commentId },
        run: async (tx, s) => {
          const updated = await updateCommentBody(s, {
            commentId: input.commentId,
            threadId: loaded.comment.threadId,
            teamId,
            body,
            editedAt: ctx.now,
          });
          if (updated === null) throw new AppError("NOT_FOUND");
          const existingMentions = await listCommentMentions(tx, { workspaceId: s.workspaceId, commentId: input.commentId });
          const newSet = new Set(readerIds);
          const prevSet = new Set(existingMentions.map((m) => m.userId));
          await deleteMentions(tx, existingMentions.filter((m) => !newSet.has(m.userId)).map((m) => m.id));
          await sup.insertAndEmitMentions(tx, ctx, { pageId: loaded.pageId, commentId: input.commentId, userIds: readerIds.filter((id) => !prevSet.has(id)) });
          const event = storedCommentUpdated({ teamId, pageId: loaded.pageId, threadId: updated.threadId, commentId: updated.id, change: "edited" });
          const hydrated = await sup.hydrateComment({ orm: tx.orm }, updated);
          return { result: { comment: hydrated }, activity: { verb: "comment.edited", targetType: "comment", targetId: updated.id, teamId, event } };
        },
        replay: async (tx, s) => {
          const replayed = await getCommentScoped({ orm: tx.orm }, s.workspaceId, input.commentId);
          if (replayed === null) throw new AppError("NOT_FOUND");
          return { comment: await sup.hydrateComment({ orm: tx.orm }, replayed.comment) };
        },
      });
    },
  );
}

function deleteCommentOp(sup: CommentSupport) {
  return op(
    "comment.delete",
    (ctx, input: DeleteCommentInput) => sup.commentFacts(ctx, input.commentId),
    async (ctx, input, facts): Promise<void> => {
      const actor = userActor(ctx);
      const loaded = await getCommentScoped(sup.deps.db, ctx.workspaceId, input.commentId);
      if (loaded === null) throw new AppError("NOT_FOUND");
      if (!canMutateCommentLocal(actor, "comment.delete", { facts, authorId: loaded.comment.author.id })) {
        throw new AppError("FORBIDDEN");
      }
      const teamId = teamIdFromFacts(facts);
      await sup.writeComment(ctx, { teamId }, {
        intent: { verb: "comment.deleted", targetType: "comment", targetId: input.commentId },
        run: async (tx, s) => {
          const deleted = await softDeleteComment(s, {
            commentId: input.commentId,
            threadId: loaded.comment.threadId,
            teamId,
            deletedAt: ctx.now,
          });
          if (!deleted) throw new AppError("NOT_FOUND");
          await deleteForComment(tx, { workspaceId: s.workspaceId, commentId: input.commentId });
          const event = storedCommentUpdated({ teamId, pageId: loaded.pageId, threadId: loaded.comment.threadId, commentId: input.commentId, change: "deleted" });
          return { result: undefined, activity: { verb: "comment.deleted", targetType: "comment", targetId: input.commentId, teamId, event } };
        },
        replay: async () => undefined,
      });
    },
  );
}

/** Comments service: every member is an `op` (`assertEveryMethodIsOp`). */
export function createCommentsService(deps: CommentsServiceDeps) {
  const sup = createCommentSupport(deps);
  return {
    listThreads: listThreadsOp(sup),
    assertCanComment: assertCanCommentOp(sup),
    createThread: createThreadOp(sup),
    reply: replyOp(sup),
    resolveThread: resolveThreadOp(sup),
    updateComment: updateCommentOp(sup),
    deleteComment: deleteCommentOp(sup),
    healAnchors: healAnchorsOp(sup),
  };
}

export type CommentsService = ReturnType<typeof createCommentsService>;
