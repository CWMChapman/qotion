import { useSyncExternalStore } from "react";
import { type SwitcherState, switcherStore } from "./store.ts";

// Selectors must return stable references or useSyncExternalStore loops.
export function useSwitcherStore<T>(select: (state: SwitcherState) => T): T {
  return useSyncExternalStore(switcherStore.subscribe, () => select(switcherStore.getState()));
}
