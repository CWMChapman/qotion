import { useSyncExternalStore } from "react";
import { apiTokensStore, type ApiTokensState } from "./store.ts";

// Selectors must return stable references or useSyncExternalStore loops.
export function useApiTokensStore<T>(select: (state: ApiTokensState) => T): T {
  return useSyncExternalStore(apiTokensStore.subscribe, () => select(apiTokensStore.getState()));
}
