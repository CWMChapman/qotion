import { useSyncExternalStore } from "react";
import { type OfflineState, offlineStore } from "./store.ts";

// Selectors must return stable references or useSyncExternalStore loops.
export function useOfflineStore<T>(select: (state: OfflineState) => T): T {
  return useSyncExternalStore(offlineStore.subscribe, () => select(offlineStore.getState()));
}
