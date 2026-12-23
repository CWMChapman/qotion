import { useSyncExternalStore } from "react";
import { pageStore, type PageState } from "./store.ts";

// Selectors must return stable references (store.ts keeps the recent list and detail objects) or this loops.
export function usePage<T>(select: (state: PageState) => T): T {
  return useSyncExternalStore(pageStore.subscribe, () => select(pageStore.getState()));
}
