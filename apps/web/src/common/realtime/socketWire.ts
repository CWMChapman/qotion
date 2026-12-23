// Pure helpers and constants for the /ws client: backoff, URL, frame parsing.
import type { UserId } from "@tn/core/contracts";

export const PING_MS = 25_000;
/** No frame this long after a ping: the link is dead. */
export const PONG_TIMEOUT_MS = 10_000;
const MAX_BACKOFF_MS = 30_000;
export const REHELLO_MS = 2_000;
export const TERMINAL_CLOSE_CODES: readonly number[] = [4403, 4426];
export const NORMAL_CLOSE_CODE = 1000;
export const DEAD_CLOSE_CODE = 4000;

export function addListener<T>(set: Set<T>, listener: T): () => void {
  set.add(listener);
  return () => {
    set.delete(listener);
  };
}

export function connectUrl(url: string, accountIndex: number, userId: UserId): string {
  const separator = url.includes("?") ? "&" : "?";
  const query = `account=${encodeURIComponent(String(accountIndex))}&user=${encodeURIComponent(userId)}`;
  return `${url}${separator}${query}`;
}

export function parseFrame(data: unknown): unknown {
  if (typeof data !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(data);
    return parsed;
  } catch {
    return null;
  }
}

// Exponential from 1 s, capped at 30 s; jitter never lifts the delay above the cap.
export function backoffDelay(attempt: number, random: () => number): number {
  const base = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** attempt);
  return Math.round(base * (0.5 + random() * 0.5));
}

export function unknownTypeOf(raw: unknown): string {
  if (typeof raw === "object" && raw !== null && "type" in raw) {
    const type: unknown = raw.type;
    if (type === "event" && "event" in raw && typeof raw.event === "string") {
      return `event:${raw.event}`;
    }
    if (typeof type === "string") return type;
  }
  return "unparseable";
}

export function assertNever(value: never): never {
  throw new Error(`unhandled realtime message: ${JSON.stringify(value)}`);
}
