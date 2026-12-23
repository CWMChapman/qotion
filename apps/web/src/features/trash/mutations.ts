import type { PageId } from "@tn/core/contracts";
import type { TrashApi } from "./api.ts";
import { errorCode, insertAt, toErrorMessage, without, withoutId, type TrashEntry } from "./entries.ts";
import type { TrashContext, TrashState } from "./types.ts";

/** The slice of the store the optimistic mutations need; keeps this file free of the list/search state machine. */
export interface TrashMutationEnv {
  api: TrashApi;
  state(): TrashState;
  apply(patch: Partial<TrashState>): void;
}

function indexOf(entries: TrashState["entries"], pageId: PageId): number {
  return entries.findIndex((entry) => entry.id === pageId);
}

/** Puts the row back with its message; a page that already left the trash stays gone, silently. */
function rollBack(env: TrashMutationEnv, { removed, index }: { removed: TrashEntry; index: number }, err: unknown): void {
  const pending = withoutId(env.state().pending, removed.id);
  if (errorCode(err) === "NOT_TRASHED") return env.apply({ pending });
  env.apply({ entries: insertAt(env.state().entries, index, removed), pending, error: toErrorMessage(err, removed) });
}

/** Optimistic remove: the row disappears immediately and comes back on error. */
export async function restoreEntry(env: TrashMutationEnv, pageId: PageId, ctx: TrashContext): Promise<void> {
  const state = env.state();
  const index = indexOf(state.entries, pageId);
  const removed = index >= 0 ? state.entries[index] : undefined;
  if (removed === undefined) return;
  env.apply({
    entries: without(state.entries, pageId),
    pending: [...state.pending, pageId],
    error: null,
    notice: null,
    restoredId: null,
  });
  try {
    const res = await env.api.restore({
      workspaceId: ctx.workspaceId,
      account: ctx.account,
      userId: ctx.userId,
      pageId,
    });
    const where = res.restoredTo === "team-root" ? " to its team root" : "";
    env.apply({
      pending: withoutId(env.state().pending, pageId),
      notice: `Restored “${removed.title === "" ? "Untitled" : removed.title}”${where}`,
      restoredId: pageId,
    });
  } catch (err) {
    rollBack(env, { removed, index }, err);
  }
}

/** Success removes the row and does not refetch: the server deletes the whole subtree in one call. */
export async function deleteEntryForever(env: TrashMutationEnv, pageId: PageId, ctx: TrashContext): Promise<void> {
  const state = env.state();
  const index = indexOf(state.entries, pageId);
  const removed = index >= 0 ? state.entries[index] : undefined;
  if (removed === undefined) return;
  env.apply({
    entries: without(state.entries, pageId),
    pending: [...state.pending, pageId],
    error: null,
    notice: null,
    restoredId: null,
  });
  try {
    const res = await env.api.deleteForever({
      workspaceId: ctx.workspaceId,
      account: ctx.account,
      userId: ctx.userId,
      pageId,
    });
    const count = res.deletedIds.length;
    env.apply({
      pending: withoutId(env.state().pending, pageId),
      notice: `Deleted ${count} page${count === 1 ? "" : "s"} forever.`,
    });
  } catch (err) {
    rollBack(env, { removed, index }, err);
  }
}
