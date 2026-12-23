import { describe, expect, it } from "vitest";
import { createWindowLimiter } from "./limits.ts";

describe("createWindowLimiter", () => {
  it("allows up to max hits and blocks subsequent hits until window rolls over", () => {
    let nowMs = 1_000_000;
    const limiter = createWindowLimiter({ max: 2, windowMs: 60_000, now: () => new Date(nowMs) });

    expect(limiter.isLimited("ip1")).toBe(false);
    expect(limiter.hit("ip1").allowed).toBe(true);
    expect(limiter.isLimited("ip1")).toBe(false);
    expect(limiter.hit("ip1").allowed).toBe(true);
    expect(limiter.isLimited("ip1")).toBe(true);
    expect(limiter.hit("ip1").allowed).toBe(false);

    nowMs += 60_000;
    expect(limiter.isLimited("ip1")).toBe(false);
    expect(limiter.hit("ip1").allowed).toBe(true);
  });

  it("caps stored keys at 10,000 and evicts the oldest key", () => {
    const nowMs = 1_000_000;
    const limiter = createWindowLimiter({ max: 5, windowMs: 60_000, now: () => new Date(nowMs) });

    for (let i = 0; i < 10_000; i += 1) {
      limiter.hit(`key-${i}`);
    }
    expect(limiter.size()).toBe(10_000);

    // Exhaust key-0's quota, then trigger eviction of oldest (key-0) by inserting key-10000.
    for (let i = 1; i < 5; i += 1) limiter.hit("key-0");
    expect(limiter.isLimited("key-0")).toBe(true);

    limiter.hit("key-10000");
    expect(limiter.size()).toBe(10_000);
    // key-0 was evicted so it is no longer limited; key-1 is still tracked.
    expect(limiter.isLimited("key-0")).toBe(false);
  });
});
