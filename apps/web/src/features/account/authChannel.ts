// Tells the other tabs of this browser that an account signed out, so none of them keeps showing its workspace.
// BroadcastChannel where it exists, else a `storage` event; neither delivers to the tab that posted.
import { UserId } from "@tn/core/contracts";
import { z } from "zod";

const CHANNEL_NAME = "tn:v1:auth";
const STORAGE_KEY = "tn:v1:auth-signal";

const AuthSignal = z.object({ type: z.literal("signed-out"), userId: UserId });

let channel: BroadcastChannel | null = null;

/** One channel object per tab: a channel never receives its own messages. */
function sharedChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === "undefined") return null;
  channel ??= new BroadcastChannel(CHANNEL_NAME);
  return channel;
}

export function postSignedOut(userId: UserId): void {
  const message = { type: "signed-out", userId };
  const open = sharedChannel();
  if (open !== null) {
    open.postMessage(message);
    return;
  }
  try {
    // Removed at once so that the next sign-out of the same user changes the key again.
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(message));
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage blocked: other tabs find out when their next request fails.
  }
}

function parseJson(text: string): unknown {
  try {
    const value: unknown = JSON.parse(text);
    return value;
  } catch {
    return null;
  }
}

let localSignOuts = 0;

/**
 * Marks that this tab is signing an account out itself: the server drops its `/ws` meanwhile, which must not be
 * handled as a sign-out from elsewhere. Returns the release function.
 */
export function holdLocalSignOut(): () => void {
  localSignOuts += 1;
  return () => {
    localSignOuts -= 1;
  };
}

export function isSigningOutHere(): boolean {
  return localSignOuts > 0;
}

/** Calls `listener` when another tab signs an account out. Returns the unsubscribe function. */
export function onSignedOut(listener: (userId: UserId) => void): () => void {
  const deliver = (data: unknown): void => {
    const parsed = AuthSignal.safeParse(data);
    if (parsed.success) listener(parsed.data.userId);
  };
  const open = sharedChannel();
  if (open !== null) {
    const handle = (event: MessageEvent): void => deliver(event.data);
    open.addEventListener("message", handle);
    return () => open.removeEventListener("message", handle);
  }
  if (typeof window === "undefined") return () => undefined;
  const handle = (event: StorageEvent): void => {
    if (event.key === STORAGE_KEY && event.newValue !== null) deliver(parseJson(event.newValue));
  };
  window.addEventListener("storage", handle);
  return () => window.removeEventListener("storage", handle);
}
