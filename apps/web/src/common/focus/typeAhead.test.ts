import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startTypeAhead, take } from "./typeAhead.ts";

let win: EventTarget;

function press(key: string): boolean {
  const event = new Event("keydown", { cancelable: true });
  Object.assign(event, { key });
  win.dispatchEvent(event);
  return event.defaultPrevented;
}

describe("typeAhead", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    win = new EventTarget();
    vi.stubGlobal("window", win);
  });
  afterEach(() => {
    vi.runAllTimers();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("hands the typed keys to the new page once, then stops listening", () => {
    const session = startTypeAhead();
    for (const key of ["N", "e", "y", "Backspace", "x", "t"]) expect(press(key)).toBe(true);
    expect(press("Enter")).toBe(true);
    expect(press("y")).toBe(true);
    session.finish("p1");
    expect(take("other")).toBe("");
    expect(take("p1")).toBe("Next\ny");
    expect(take("p1")).toBe("");
    expect(press("a")).toBe(false);
  });

  it("leaves Enter to the focused control once the page exists", () => {
    const session = startTypeAhead();
    session.finish("p1");
    expect(press("Enter")).toBe(false);
    expect(press("a")).toBe(true);
    expect(take("p1")).toBe("a");
  });

  it.each([
    { label: "a failed create", end: (cancel: () => void) => cancel() },
    { label: "five seconds", end: () => vi.advanceTimersByTime(5000) },
  ])("drops the buffer after $label", ({ end }) => {
    const session = startTypeAhead();
    press("a");
    end(session.cancel);
    session.finish("p1");
    expect(take("p1")).toBe("");
    expect(press("b")).toBe(false);
  });
});
