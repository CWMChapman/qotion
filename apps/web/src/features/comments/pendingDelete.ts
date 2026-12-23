// Delete with Undo: the comment is hidden at once and only deleted when its toast has run out.
import type { CommentId, Thread } from "@tn/core/contracts";
import { toastStore } from "../../common/ui/index.ts";
import { commentsApi } from "./api.ts";
import { isEmptied } from "./optimistic.ts";
import type { CommentsContext } from "./types.ts";
import { commentsStore } from "./useStore.ts";
import { randomUuid } from "../../common/id/randomUuid.ts";

export const UNDO_MS = 6000;

let hidden: ReadonlySet<CommentId> = new Set();
const listeners = new Set<() => void>();

function setHidden(id: CommentId, on: boolean): void {
  const next = new Set(hidden);
  if (on) next.add(id);
  else next.delete(id);
  hidden = next;
  for (const listener of listeners) listener();
}

export const pendingDeletes = {
  get: (): ReadonlySet<CommentId> => hidden,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

/** Deletes still inside their Undo window. */
const waiting = new Map<CommentId, { ctx: CommentsContext; timer: ReturnType<typeof setTimeout> }>();

async function commit(ctx: CommentsContext, id: CommentId): Promise<void> {
  waiting.delete(id);
  try {
    // The reader may have moved to another page; the store only knows the open one (and reports its own errors).
    await (commentsStore.getState().pageId === ctx.pageId
      ? commentsStore.actions.remove(id)
      : commentsApi.remove(ctx, id, randomUuid()));
  } catch {
    toastStore.show({ message: "Couldn't delete comment" });
  } finally {
    setHidden(id, false);
  }
}

/** A reload or tab close ends the Undo window: send what is still waiting. */
function flushWaiting(): void {
  for (const [id, entry] of waiting) {
    clearTimeout(entry.timer);
    void commitOnUnload(entry.ctx, id);
  }
}

/** An unload cancels a normal request, so this one is sent with keepalive. */
async function commitOnUnload(ctx: CommentsContext, id: CommentId): Promise<void> {
  waiting.delete(id);
  try {
    await commentsApi.removeKeepalive(ctx, id, randomUuid());
    // The page may live on (back/forward cache): fetch what the server has now.
    if (commentsStore.getState().pageId === ctx.pageId) await commentsStore.actions.refresh();
  } catch {
    toastStore.show({ message: "Couldn't delete comment" });
  } finally {
    setHidden(id, false);
  }
}

if (typeof window !== "undefined") window.addEventListener("pagehide", flushWaiting);

export function removeWithUndo(ctx: CommentsContext, id: CommentId): void {
  setHidden(id, true);
  const timer = setTimeout(() => void commit(ctx, id), UNDO_MS);
  waiting.set(id, { ctx, timer });
  toastStore.show({
    message: "Comment deleted",
    durationMs: UNDO_MS,
    action: {
      label: "Undo",
      onAction: () => {
        // Already sent (page was hidden): there is nothing left to undo.
        if (!waiting.delete(id)) return;
        clearTimeout(timer);
        setHidden(id, false);
      },
    },
  });
}

/** The threads as the reader should see them: pending deletes applied, emptied threads dropped. */
export function visibleThreads(threads: readonly Thread[], pending: ReadonlySet<CommentId>): Thread[] {
  return threads
    .map((thread) => ({
      ...thread,
      comments: thread.comments.map((c) => (pending.has(c.id) ? { ...c, body: null, deletedAt: c.createdAt } : c)),
    }))
    .filter((thread) => !isEmptied(thread));
}
