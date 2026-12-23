export interface WindowLimiterOptions {
  max: number;
  windowMs: number;
  now: () => Date;
}

export interface WindowHitResult {
  allowed: boolean;
  retryAfterSec: number;
}

export interface WindowLimiter {
  hit(key: string): WindowHitResult;
  isLimited(key: string): boolean;
  size(): number;
}

interface WindowEntry {
  count: number;
  resetAt: number;
}

const KEY_CAP = 10_000;

function evictOne(entries: Map<string, WindowEntry>, nowMs: number): void {
  for (const [key, entry] of entries) {
    if (nowMs >= entry.resetAt) {
      entries.delete(key);
      return;
    }
  }
  const oldest = entries.keys().next();
  if (!oldest.done) entries.delete(oldest.value);
}

/**
 * Fixed-window per-instance rate limiter with a 10,000-key cap (oldest evicted).
 * No shared state across instances (SKILL §2).
 */
export function createWindowLimiter(opts: WindowLimiterOptions): WindowLimiter {
  const { max, windowMs, now } = opts;
  const entries = new Map<string, WindowEntry>();

  function isLimited(key: string): boolean {
    const nowMs = now().getTime();
    const entry = entries.get(key);
    if (entry === undefined || nowMs >= entry.resetAt) return false;
    return entry.count >= max;
  }

  function hit(key: string): WindowHitResult {
    const nowMs = now().getTime();
    const existing = entries.get(key);
    if (existing === undefined || nowMs >= existing.resetAt) {
      if (existing !== undefined) entries.delete(key);
      else if (entries.size >= KEY_CAP) evictOne(entries, nowMs);
      const resetAt = nowMs + windowMs;
      entries.set(key, { count: 1, resetAt });
      const retryAfterSec = Math.max(1, Math.ceil(windowMs / 1000));
      return { allowed: max >= 1, retryAfterSec };
    }
    existing.count += 1;
    const ttlMs = Math.max(0, existing.resetAt - nowMs);
    const retryAfterSec = Math.max(1, Math.ceil(ttlMs / 1000));
    return { allowed: existing.count <= max, retryAfterSec };
  }

  return { hit, isLimited, size: () => entries.size };
}
