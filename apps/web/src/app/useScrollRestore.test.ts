import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { restoreScroll, scrollPlan } from "./useScrollRestore.ts";

const from = { pathname: "/a", key: "1", action: "push" as const };
const saved = new Map([["0", 1200]]);

describe("scrollPlan", () => {
  it.each([
    { label: "Back to a saved page", next: { pathname: "/b", key: "0", action: "pop" as const }, expected: { kind: "restore", top: 1200 } },
    { label: "Back to an unknown entry", next: { pathname: "/b", key: "9", action: "pop" as const }, expected: { kind: "top" } },
    { label: "a new page", next: { pathname: "/b", key: "0", action: "push" as const }, expected: { kind: "top" } },
    { label: "a query change", next: { pathname: "/a", key: "0", action: "pop" as const }, expected: { kind: "keep" } },
  ])("$label", ({ next, expected }) => {
    expect(scrollPlan(from, next, saved)).toEqual(expected);
  });
});

describe("restoreScroll", () => {
  let frames: Array<() => void> = [];
  beforeEach(() => {
    frames = [];
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("requestAnimationFrame", (cb: () => void) => frames.push(cb));
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("retries until the content is tall enough", () => {
    const el = { scrollTop: 0, scrollHeight: 500, clientHeight: 500 };
    const done = vi.fn();
    restoreScroll(el as HTMLElement, 1200, done);
    expect(done).not.toHaveBeenCalled();
    el.scrollHeight = 3000;
    frames.shift()?.();
    expect(el.scrollTop).toBe(1200);
    expect(done).toHaveBeenCalledOnce();
    expect(frames).toHaveLength(0);
  });
});
