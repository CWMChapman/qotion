import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type ReachabilitySource,
  forgetSource,
  hasRecentFailure,
  isServerDown,
  isServerReachable,
  reportReachable,
  reportUnreachable,
  resetConnectivity,
  subscribeReachable,
  UNREACHABLE_AFTER_MS,
} from "./connectivity.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  resetConnectivity();
  vi.useRealTimers();
});

describe("connectivity", () => {
  it("turns unreachable after the grace period, and back on a success", () => {
    const changed = vi.fn();
    const unsubscribe = subscribeReachable(changed);
    reportUnreachable("ws");
    vi.advanceTimersByTime(UNREACHABLE_AFTER_MS - 1);
    expect(isServerReachable()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(isServerReachable()).toBe(false);
    reportReachable("collab");
    expect(isServerReachable()).toBe(true);
    expect(changed).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  it("turns unreachable on the third consecutive failure", () => {
    reportUnreachable("collab");
    reportUnreachable("collab");
    expect(isServerReachable()).toBe(true);
    reportUnreachable("collab");
    expect(isServerReachable()).toBe(false);
  });

  it.each<[ReachabilitySource, boolean]>([
    ["http", false],
    ["ws", true],
  ])("after a socket failure, a %s success leaves reachable=%s", (source, expected) => {
    reportUnreachable("ws");
    vi.advanceTimersByTime(UNREACHABLE_AFTER_MS);
    reportReachable(source);
    expect(isServerReachable()).toBe(expected);
  });

  it("forgets a source that has gone away, and keeps the others", () => {
    reportUnreachable("ws");
    reportUnreachable("collab");
    vi.advanceTimersByTime(UNREACHABLE_AFTER_MS);
    forgetSource("ws");
    expect(isServerReachable()).toBe(false);
    forgetSource("collab");
    expect(isServerReachable()).toBe(true);
  });

  it("gives earlier failures a fresh grace period when the browser comes back online", async () => {
    let online = (): void => {};
    vi.stubGlobal("addEventListener", (type: string, listener: () => void) => {
      if (type === "online") online = listener;
    });
    vi.resetModules();
    const fresh = await import("./connectivity.ts");
    vi.unstubAllGlobals();
    fresh.reportUnreachable("ws");
    vi.advanceTimersByTime(UNREACHABLE_AFTER_MS);
    expect(fresh.isServerReachable()).toBe(false);
    online();
    expect(fresh.isServerReachable()).toBe(true);
    vi.advanceTimersByTime(UNREACHABLE_AFTER_MS - 1);
    expect(fresh.isServerReachable()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(fresh.isServerReachable()).toBe(false);
    fresh.resetConnectivity();
  });
});

describe("connectivity: what has failed", () => {
  it("knows of a failure at once, before the server counts as unreachable", () => {
    expect(hasRecentFailure()).toBe(false);
    reportUnreachable("collab");
    expect(hasRecentFailure()).toBe(true);
    expect(isServerReachable()).toBe(true);
    forgetSource("collab");
    expect(hasRecentFailure()).toBe(false);
  });

  it("calls the server down only when HTTP keeps failing along with a socket", () => {
    for (let i = 0; i < 3; i++) reportUnreachable("http");
    expect(isServerDown()).toBe(false);
    reportUnreachable("ws");
    expect(isServerDown()).toBe(true);
    reportReachable("http");
    expect(isServerDown()).toBe(false);
  });
});
