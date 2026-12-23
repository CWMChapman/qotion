// Which range and block threads the highlight pass of a page body found without their text.
// The editor reports; the panel reads.
import { useSyncExternalStore } from "react";
import type { ThreadId } from "@tn/core/contracts";

let current: ReadonlySet<ThreadId> = new Set();
const listeners = new Set<() => void>();

/** `seen` are the threads of one pass; only their state changes, so two bodies (page and peek) do not clash. */
export function reportOrphans(seen: Iterable<ThreadId>, orphaned: readonly ThreadId[]): void {
  const next = new Set(current);
  for (const id of seen) next.delete(id);
  for (const id of orphaned) next.add(id);
  if (next.size === current.size && [...next].every((id) => current.has(id))) return;
  current = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const currentOrphans = (): ReadonlySet<ThreadId> => current;

export function useOrphans(): ReadonlySet<ThreadId> {
  return useSyncExternalStore(subscribe, () => current);
}
