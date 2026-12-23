import { useSyncExternalStore } from "react";
import { connectionsStore, type ConnectionsState } from "./store.ts";

// Selectors must return stable references or useSyncExternalStore loops.
export function useConnectionsStore<T>(select: (state: ConnectionsState) => T): T {
  return useSyncExternalStore(connectionsStore.subscribe, () => select(connectionsStore.getState()));
}
