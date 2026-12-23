// The start of the top bar, handed to whichever page puts a control there (a row's "Back to peek").
import { useSyncExternalStore } from "react";

let slot: HTMLElement | null = null;
const listeners = new Set<() => void>();

/** Ref callback of the top bar's start slot. */
export function setTopBarStartSlot(element: HTMLElement | null): void {
  slot = element;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useTopBarStartSlot(): HTMLElement | null {
  return useSyncExternalStore(subscribe, () => slot);
}
