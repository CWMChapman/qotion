import { useSyncExternalStore } from "react";
import { sidebarStore, type SidebarState } from "./store.ts";

// Selectors must return stable references (store.ts rebuilds the index on commit) or this loops.
export function useSidebar<T>(select: (state: SidebarState) => T): T {
  return useSyncExternalStore(sidebarStore.subscribe, () => select(sidebarStore.getState()));
}
