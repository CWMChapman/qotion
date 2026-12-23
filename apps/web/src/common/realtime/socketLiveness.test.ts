import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLiveness } from "./socketLiveness.ts";

function setup() {
  const onDead = vi.fn();
  const liveness = createLiveness({
    timer: (fn, ms) => globalThis.setTimeout(fn, ms),
    now: () => Date.now(),
    onDead,
  });
  return { liveness, onDead };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("createLiveness", () => {
  it("is dead when nothing arrives for 10 s after a ping, even if more pings follow", () => {
    const { liveness, onDead } = setup();
    liveness.pingSent();
    vi.advanceTimersByTime(6_000);
    liveness.pingSent();
    vi.advanceTimersByTime(3_999);
    expect(onDead).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onDead).toHaveBeenCalledTimes(1);
  });

  it("is reset by any frame", () => {
    const { liveness, onDead } = setup();
    liveness.pingSent();
    vi.advanceTimersByTime(9_000);
    liveness.frameSeen();
    vi.advanceTimersByTime(60_000);
    expect(onDead).not.toHaveBeenCalled();
    expect(liveness.silentFor()).toBe(60_000);
  });
});
