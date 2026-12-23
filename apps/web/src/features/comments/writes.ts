import {
  type BlockAnchor,
  type Comment,
  type CommentBody,
  type CommentId,
  CommentId as CommentIdSchema,
  HEAL_ANCHORS_MAX,
  type HealAnchorItem,
  type HealAnchorResult,
  type ThreadAnchorInput,
  type ThreadAnchorOut,
  type ThreadId,
  ThreadId as ThreadIdSchema,
  type Thread,
} from "@tn/core/contracts";
import { findThread, mapComment, mapThread, settleComment, settleThread, threadOfComment, upsertThread, dropThread } from "./optimistic.ts";
import { ApiError } from "../../common/api/index.ts";
import { keepClientKey } from "./clientKeys.ts";
import { type Internals, nowIso, optimistic, refresh, setState } from "./core.ts";
import type { CommentsContext, CreateThreadInput } from "./types.ts";

// The comment writes. Each builds its optimistic step from the state at call time and returns when settled.

function authorOf(ctx: CommentsContext): Comment["author"] {
  return { kind: "user", id: ctx.userId, clientId: null, ...(ctx.userName === undefined ? {} : { name: ctx.userName }) };
}

function commentById(threads: readonly Thread[], commentId: CommentId): Comment | undefined {
  return threadOfComment(threads, commentId)?.comments.find((comment) => comment.id === commentId);
}

/** The optimistic copy of the anchor; a range sent without its block waits for the server to derive it. */
function localAnchor(input: CreateThreadInput): { anchor: ThreadAnchorOut; blockId: BlockAnchor | null } {
  const anchor: ThreadAnchorInput =
    input.anchor ?? (input.blockId === undefined ? { v: 1, kind: "page" } : { v: 1, kind: "block", blockId: input.blockId });
  const blockId = anchor.kind === "page" ? null : (anchor.blockId ?? input.blockId ?? null);
  return { anchor, blockId };
}

export interface NewThread extends CreateThreadInput {
  /** Told the optimistic thread's id once it is in the list. */
  onShown?: (threadId: ThreadId) => void;
}

export async function createThreadWrite(
  internals: Internals,
  ctx: CommentsContext,
  input: NewThread,
): Promise<boolean> {
  const at = nowIso(internals);
  const threadId: ThreadId = ThreadIdSchema.parse(internals.newId());
  const tempCommentId: CommentId = CommentIdSchema.parse(internals.newId());
  const thread: Thread = {
    id: threadId,
    pageId: ctx.pageId,
    ...localAnchor(input),
    createdBy: ctx.userId,
    createdAt: at,
    lastActivityAt: at,
    resolvedAt: null,
    resolvedBy: null,
    version: 0,
    comments: [
      { id: tempCommentId, threadId, author: authorOf(ctx), body: input.body, createdAt: at, editedAt: null, deletedAt: null, version: 0 },
    ],
  };
  const sent = optimistic(internals, {
    failure: "post",
    apply: (threads) => upsertThread(threads, thread),
    rollback: (threads) => dropThread(threads, threadId),
    send: (cmid) => internals.api.createThread(ctx, { blockId: input.blockId, anchor: input.anchor, body: input.body }, cmid),
    settle: (threads, res) => {
      keepClientKey(res.thread.id, threadId);
      const [first] = res.thread.comments;
      if (first) keepClientKey(first.id, tempCommentId);
      return settleThread(threads, threadId, res.thread);
    },
  });
  if (internals.state.threads.some((t) => t.id === threadId)) input.onShown?.(threadId);
  return sent;
}

export async function replyWrite(internals: Internals, ctx: CommentsContext, input: { threadId: ThreadId; body: CommentBody }): Promise<boolean> {
  const { threadId, body } = input;
  const temp: Comment = {
    id: CommentIdSchema.parse(internals.newId()),
    threadId,
    author: authorOf(ctx),
    body,
    createdAt: nowIso(internals),
    editedAt: null,
    deletedAt: null,
    version: 0,
  };
  const prevAt = findThread(internals.state.threads, threadId)?.lastActivityAt;
  return optimistic(internals, {
    failure: "post",
    apply: (threads) =>
      mapThread(threads, threadId, (t) => ({ ...t, lastActivityAt: temp.createdAt, comments: [...t.comments, temp] })),
    rollback: (threads) =>
      mapThread(threads, threadId, (t) => ({
        ...t,
        lastActivityAt: prevAt ?? t.lastActivityAt,
        comments: t.comments.filter((c) => c.id !== temp.id),
      })),
    send: (cmid) => internals.api.reply(ctx, input, cmid),
    settle: (threads, res) => {
      keepClientKey(res.comment.id, temp.id);
      return settleComment(threads, { threadId, tempId: temp.id, server: res.comment });
    },
  });
}

export async function editWrite(internals: Internals, ctx: CommentsContext, input: { commentId: CommentId; body: CommentBody }): Promise<boolean> {
  const { commentId, body } = input;
  const prev = commentById(internals.state.threads, commentId);
  if (prev === undefined) return false;
  return optimistic(internals, {
    failure: "edit",
    apply: (threads) => mapComment(threads, commentId, (c) => ({ ...c, body, editedAt: nowIso(internals) })),
    rollback: (threads) => mapComment(threads, commentId, () => prev),
    send: (cmid) => internals.api.edit(ctx, input, cmid),
    settle: (threads, res) => mapComment(threads, commentId, () => res.comment),
  });
}

export async function removeWrite(internals: Internals, ctx: CommentsContext, commentId: CommentId): Promise<void> {
  const prev = commentById(internals.state.threads, commentId);
  if (prev === undefined) return;
  await optimistic(internals, {
    failure: "update",
    apply: (threads) => mapComment(threads, commentId, (c) => ({ ...c, body: null, deletedAt: nowIso(internals) })),
    rollback: (threads) => mapComment(threads, commentId, () => prev),
    send: (cmid) => internals.api.remove(ctx, commentId, cmid),
    settle: (threads) => [...threads],
  });
}

export async function resolveWrite(internals: Internals, ctx: CommentsContext, input: { threadId: ThreadId; resolved: boolean }): Promise<void> {
  const { threadId, resolved } = input;
  const prev = findThread(internals.state.threads, threadId);
  if (prev === undefined) return;
  const at = nowIso(internals);
  await optimistic(internals, {
    failure: "update",
    apply: (threads) =>
      mapThread(threads, threadId, (t) => ({
        ...t,
        resolvedAt: resolved ? at : null,
        resolvedBy: resolved ? ctx.userId : null,
      })),
    rollback: (threads) => mapThread(threads, threadId, () => prev),
    send: (cmid) => internals.api.resolve(ctx, input, cmid),
    settle: (threads, res) => upsertThread(threads, res.thread),
  });
}

/** Refusals that would repeat for the same doc. */
const FINAL_HEAL_CODES: ReadonlySet<string> = new Set(["ANCHOR_HEAL_REFUSED", "INVALID_INPUT"]);
const FINAL_HEAL_CALL_CODES: ReadonlySet<string> = new Set(["PAGE_TRASHED", "INVALID_INPUT", "FORBIDDEN", "NOT_FOUND"]);

/** A whole call that failed for a reason that sending it again cannot fix. */
function isFinalHealFailure(err: unknown): boolean {
  if (!(err instanceof ApiError)) return false;
  if (FINAL_HEAL_CALL_CODES.has(err.code)) return true;
  return err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429;
}

function refuseHeals(internals: Internals, ctx: CommentsContext, heals: readonly HealAnchorItem[]): void {
  if (internals.state.pageId !== ctx.pageId) return;
  setState(internals, { healRefused: new Set([...internals.state.healRefused, ...heals.map((item) => item.threadId)]) });
}

function applyHealResults(internals: Internals, results: readonly HealAnchorResult[]): void {
  let threads = internals.state.threads;
  const refused = new Set(internals.state.healRefused);
  let gone = false;
  for (const { threadId, status, thread, code = "" } of results) {
    const current = findThread(threads, threadId);
    if (thread !== undefined) {
      if (current !== undefined && thread.version >= current.version) threads = upsertThread(threads, thread);
    } else if (status === "rejected") {
      if (FINAL_HEAL_CODES.has(code)) refused.add(threadId);
      gone ||= code === "NOT_FOUND" || code === "THREAD_RESOLVED";
    }
  }
  setState(internals, { threads, healRefused: refused });
  if (gone) void refresh(internals);
}

/** A background repair: nothing optimistic and no error shown. Refused threads are left out. */
export async function healAnchorsWrite(internals: Internals, ctx: CommentsContext, heals: readonly HealAnchorItem[]): Promise<void> {
  if (!internals.isOnline()) return;
  // The server accepts each thread once per call; the last item for a thread wins.
  const unique = new Map(heals.map((item) => [item.threadId, item]));
  const wanted = [...unique.values()].filter((item) => !internals.state.healRefused.has(item.threadId));
  for (let from = 0; from < wanted.length; from += HEAL_ANCHORS_MAX) {
    const batch = wanted.slice(from, from + HEAL_ANCHORS_MAX);
    const cmid = internals.newId();
    internals.ownMutations.add(cmid);
    try {
      const res = await internals.api.healAnchors(ctx, batch, cmid);
      if (internals.state.pageId !== ctx.pageId) return;
      applyHealResults(internals, res.results);
    } catch (err) {
      internals.ownMutations.delete(cmid);
      if (isFinalHealFailure(err)) {
        refuseHeals(internals, ctx, batch);
      } else {
        // The write may have landed with its echo already skipped, so read the list again.
        void refresh(internals);
      }
      return;
    }
  }
}
