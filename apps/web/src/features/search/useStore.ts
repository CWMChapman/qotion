import { useSyncExternalStore } from "react";
import { type SearchState, searchStore } from "./store.ts";

// Selectors must return stable references or useSyncExternalStore loops.
export function useSearchStore<T>(select: (state: SearchState) => T): T {
  return useSyncExternalStore(searchStore.subscribe, () => select(searchStore.getState()));
}
