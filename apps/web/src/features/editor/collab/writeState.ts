import { parseCollabStateless } from "@tn/core/contracts";
import type { CollabStatelessMessage } from "@tn/core/contracts";

export type ReadOnlyReason = Extract<CollabStatelessMessage, { type: "read-only" }>["reason"];
export type WriteState = { writable: true } | { writable: false; reason: ReadOnlyReason };

export const INITIAL_WRITE_STATE: WriteState = { writable: true };

/** Folds one stateless payload into the write state; unknown or malformed messages change nothing. */
export function nextWriteState(prev: WriteState, payload: unknown): WriteState {
  const message = parseCollabStateless(payload);
  if (message.type === "read-only") return { writable: false, reason: message.reason };
  if (message.type === "writable") return INITIAL_WRITE_STATE;
  return prev;
}
