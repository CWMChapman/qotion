import { useSyncExternalStore } from "react";
import { type TrashState, trashStore } from "./store.ts";

// Selectors must return stable references or useSyncExternalStore loops.
export function useTrashStore<T>(select: (state: TrashState) => T): T {
  return useSyncExternalStore(trashStore.subscribe, () => select(trashStore.getState()));
}
