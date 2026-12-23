import { afterEach, describe, expect, it, vi } from "vitest";
import { requestPageFocus, takePageFocus } from "./pageFocus.ts";

describe("pageFocus", () => {
  afterEach(() => void vi.useRealTimers());

  it("is taken once by the page asked for, and expires when nobody takes it", () => {
    vi.useFakeTimers();
    requestPageFocus("p1");
    expect(takePageFocus("p2")).toBe(false);
    expect(takePageFocus("p1")).toBe(true);
    expect(takePageFocus("p1")).toBe(false);
    requestPageFocus("p1");
    vi.advanceTimersByTime(3001);
    expect(takePageFocus("p1")).toBe(false);
  });
});
