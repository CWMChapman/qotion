import { useSyncExternalStore } from "react";
import { membersStore, type MembersState } from "./store.ts";

// Selectors must return stable references or useSyncExternalStore loops.
export function useMembersStore<T>(select: (state: MembersState) => T): T {
  return useSyncExternalStore(membersStore.subscribe, () => select(membersStore.getState()));
}
