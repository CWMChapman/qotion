// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { whenMenuCloses } from "./BlockHandleMenu.tsx";

function openMenu(): HTMLElement {
  const menu = document.createElement("div");
  menu.className = "bn-drag-handle-menu";
  document.body.append(menu);
  return menu;
}

/** Mutation observers report in a microtask. */
const observed = (): Promise<void> => Promise.resolve();

describe("whenMenuCloses", () => {
  afterEach(() => document.body.replaceChildren());

  it("acts on the close that the current key caused", async () => {
    const menu = openMenu();
    const then = vi.fn();
    whenMenuCloses(then);
    menu.remove();
    await observed();
    expect(then).toHaveBeenCalledOnce();
  });

  it("gives up once, on a key or after the wait, when the menu stays", () => {
    vi.useFakeTimers();
    openMenu();
    const [then, onKey, onTimer] = [vi.fn(), vi.fn(), vi.fn()];
    whenMenuCloses(then, onKey);
    window.dispatchEvent(new Event("keydown"));
    whenMenuCloses(then, onTimer);
    vi.advanceTimersByTime(500);
    window.dispatchEvent(new Event("keydown"));
    expect([then.mock.calls.length, onKey.mock.calls.length, onTimer.mock.calls.length]).toEqual([0, 1, 1]);
    vi.useRealTimers();
  });

  it.each(["keydown", "pointerdown"])("ignores a close after a later %s", async (type) => {
    const menu = openMenu();
    const then = vi.fn();
    whenMenuCloses(then);
    window.dispatchEvent(new Event(type));
    menu.remove();
    await observed();
    expect(then).not.toHaveBeenCalled();
  });
});
