import { useSyncExternalStore } from "react";
import { type TeamsState, teamsStore } from "./store.ts";

/** Subscribe to a slice of `teamsStore`; selectors must return stable references. */
export function useTeamsStore<T>(select: (state: TeamsState) => T): T {
  return useSyncExternalStore(teamsStore.subscribe, () => select(teamsStore.getState()));
}
