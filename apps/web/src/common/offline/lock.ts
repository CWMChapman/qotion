// One lock per user over the outbox, so a replay and a queue rewrite never interleave (across tabs where supported).
import type { UserId } from "@tn/core/contracts";

const fallbackLocks = new Map<UserId, Promise<unknown>>();

export async function withUserLock<T>(userId: UserId, fn: () => Promise<T>): Promise<T> {
  if (typeof navigator !== "undefined" && navigator.locks !== undefined) {
    return await navigator.locks.request(`tn:v1:outbox:${userId}`, fn);
  }
  const prev = fallbackLocks.get(userId) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  fallbackLocks.set(userId, next);
  try {
    return await next;
  } finally {
    if (fallbackLocks.get(userId) === next) fallbackLocks.delete(userId);
  }
}
