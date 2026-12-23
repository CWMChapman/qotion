import { useSyncExternalStore } from "react";
import { type CommentsState, createCommentsStore } from "./store.ts";

// One store per tab: the open page's threads. Selectors must return stable references.
export const commentsStore = createCommentsStore();

export function useCommentsStore<T>(select: (state: CommentsState) => T): T {
  return useSyncExternalStore(commentsStore.subscribe, () => select(commentsStore.getState()));
}
