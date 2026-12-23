import type { Comment, CommentId, Thread, ThreadId } from "@tn/core/contracts";
import { type InlineThread, knownAnchor } from "./types.ts";

// Pure transforms over the thread list. Every write applies one of these first and inverts it on error.

export function mapThread(threads: readonly Thread[], threadId: ThreadId, fn: (thread: Thread) => Thread): Thread[] {
  return threads.map((thread) => (thread.id === threadId ? fn(thread) : thread));
}

export function findThread(threads: readonly Thread[], threadId: ThreadId): Thread | undefined {
  return threads.find((thread) => thread.id === threadId);
}

export function threadOfComment(threads: readonly Thread[], commentId: CommentId): Thread | undefined {
  return threads.find((thread) => thread.comments.some((comment) => comment.id === commentId));
}

/** Replaces a thread by id, or appends it when it is not there yet. */
export function upsertThread(threads: readonly Thread[], thread: Thread): Thread[] {
  return threads.some((t) => t.id === thread.id)
    ? threads.map((t) => (t.id === thread.id ? thread : t))
    : [...threads, thread];
}

export function dropThread(threads: readonly Thread[], threadId: ThreadId): Thread[] {
  return threads.filter((thread) => thread.id !== threadId);
}

/** Swaps an optimistic thread for the server's copy; a live refetch may already have added the server copy. */
export function settleThread(threads: readonly Thread[], tempId: ThreadId, server: Thread): Thread[] {
  const without = dropThread(threads, tempId);
  return upsertThread(without, server);
}

export function mapComment(threads: readonly Thread[], commentId: CommentId, fn: (comment: Comment) => Comment): Thread[] {
  return threads.map((thread) =>
    thread.comments.some((comment) => comment.id === commentId)
      ? { ...thread, comments: thread.comments.map((comment) => (comment.id === commentId ? fn(comment) : comment)) }
      : thread,
  );
}

/** Swaps an optimistic comment for the server's copy inside its thread, without duplicating it. */
export function settleComment(
  threads: readonly Thread[],
  settle: { threadId: ThreadId; tempId: CommentId; server: Comment },
): Thread[] {
  return mapThread(threads, settle.threadId, (thread) => {
    const kept = thread.comments.filter((comment) => comment.id !== settle.tempId && comment.id !== settle.server.id);
    return { ...thread, comments: [...kept, settle.server] };
  });
}

/** Every comment is deleted, so there is nothing left to show. */
export function isEmptied(thread: Thread): boolean {
  return thread.comments.length > 0 && thread.comments.every((comment) => comment.deletedAt !== null);
}

/** Open threads that hang in the text; resolved, emptied and page-level ones are left out. */
export function inlineThreadsOf(threads: readonly Thread[]): InlineThread[] {
  const inline: InlineThread[] = [];
  for (const thread of threads) {
    if (thread.resolvedAt !== null || isEmptied(thread)) continue;
    const anchor = knownAnchor(thread);
    if (anchor.kind !== "page") inline.push({ ...thread, anchor });
  }
  return inline;
}

/** Resolved range threads: not drawn, but their text can still be lost, which the panel says. */
export function resolvedRangesOf(threads: readonly Thread[]): InlineThread[] {
  const ranges: InlineThread[] = [];
  for (const thread of threads) {
    if (thread.resolvedAt === null || isEmptied(thread)) continue;
    const anchor = knownAnchor(thread);
    if (anchor.kind === "range") ranges.push({ ...thread, anchor });
  }
  return ranges;
}
