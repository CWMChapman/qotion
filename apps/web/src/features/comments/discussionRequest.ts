// The title's "Add comment" asks the page discussion (a sibling of the header) to open its box.
import type { PageId } from "@tn/core/contracts";

export interface PageCommentRequest {
  pageId: PageId;
  /** Moves on each use, so a repeat focuses the box again. */
  seq: number;
}

let requested: PageCommentRequest | null = null;
let seq = 0;
const listeners = new Set<() => void>();

function set(next: PageCommentRequest | null): void {
  requested = next;
  for (const listener of listeners) listener();
}

export const requestPageComment = (pageId: PageId): void => set({ pageId, seq: ++seq });
export const requestedPageComment = (): PageCommentRequest | null => requested;

/** The page was left: its request must not reopen the box on the next visit. */
export function clearPageCommentRequest(pageId: PageId): void {
  if (requested?.pageId === pageId) set(null);
}

export function subscribePageCommentRequest(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
