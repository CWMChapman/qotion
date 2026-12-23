import { afterEach, describe, expect, it, vi } from "vitest";
import { navigate } from "../routing/index.ts";
import { openOverlay } from "./useBackToClose.ts";

interface Entry {
  state: unknown;
  href: string;
}

/**
 * With `deferred`, traversals land on `flush()`, as in a browser. `fromCall` picks Chromium's behaviour (the
 * offset counts from the entry current at the call); the default is the HTML spec's (at traversal time).
 */
function fakeWindow({ deferred = false, fromCall = false } = {}) {
  const entries: Entry[] = [{ state: { key: "a" }, href: "/a" }];
  let index = 0;
  const queue: (() => void)[] = [];
  const win = new EventTarget() as EventTarget & Record<string, unknown>;
  const traverse = (delta: number): void => {
    const origin = index;
    const run = (): void => {
      index = (fromCall ? origin : index) + delta;
      win.dispatchEvent(new Event("popstate"));
    };
    if (deferred) queue.push(run);
    else run();
  };
  const back = vi.fn(() => traverse(-1));
  const history = {
    get state() {
      return entries[index]!.state;
    },
    pushState: (state: unknown, _t: string, href = entries[index]!.href) => {
      entries.splice(++index, entries.length, { state, href });
    },
    replaceState: (state: unknown, _t: string, href = entries[index]!.href) => {
      entries[index] = { state, href };
    },
    back,
    forward: () => traverse(1),
  };
  Object.assign(win, { history, location: { get href() { return entries[index]!.href; } } });
  const flush = (): void => {
    while (queue.length > 0) queue.shift()!();
  };
  return { win: win as unknown as Window, history, back, flush, depth: () => index };
}

const tick = () => new Promise<void>((resolve) => queueMicrotask(resolve));

describe("openOverlay", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("pushes on open, closes on Back and hides that popstate from other listeners", () => {
    const { win, back, history, depth } = fakeWindow();
    const onBack = vi.fn();
    const other = vi.fn();
    openOverlay(onBack, win);
    win.addEventListener("popstate", other);
    expect(depth()).toBe(1);
    expect(history.state).toMatchObject({ key: "a" });
    history.back();
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(other).not.toHaveBeenCalled();
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("calls back() once on a UI close", async () => {
    const { win, back, depth } = fakeWindow();
    const release = openOverlay(vi.fn(), win);
    release();
    release();
    await tick();
    expect(back).toHaveBeenCalledTimes(1);
    expect(depth()).toBe(0);
  });

  it("does not call back() after a route change", async () => {
    const { win, back, history } = fakeWindow();
    const release = openOverlay(vi.fn(), win);
    history.pushState({ key: "b" }, "", "/b");
    release();
    await tick();
    expect(back).not.toHaveBeenCalled();
  });

  it("closes only the top overlay, and stays open when Back consumed one level", () => {
    const { win, history, depth } = fakeWindow();
    const lower = vi.fn(() => true);
    const upper = vi.fn();
    openOverlay(lower, win);
    openOverlay(upper, win);
    history.back();
    expect(upper).toHaveBeenCalledTimes(1);
    expect(lower).not.toHaveBeenCalled();
    history.back();
    expect(lower).toHaveBeenCalledTimes(1);
    expect(depth()).toBe(1);
  });

  it("reuses the entry when one overlay replaces another", async () => {
    const { win, back, depth } = fakeWindow();
    openOverlay(vi.fn(), win)();
    openOverlay(vi.fn(), win);
    await tick();
    expect(back).not.toHaveBeenCalled();
    expect(depth()).toBe(1);
  });

  it.each([
    { engine: "spec", fromCall: false, replace: false },
    { engine: "spec", fromCall: false, replace: true },
    { engine: "Chromium", fromCall: true, replace: false },
    { engine: "Chromium", fromCall: true, replace: true },
  ])("keeps a navigation made while its back() is in flight ($engine, replace: $replace)", async ({ fromCall, replace }) => {
    const { win, history, flush } = fakeWindow({ deferred: true, fromCall });
    vi.stubGlobal("window", win);
    const release = openOverlay(vi.fn(), win);
    const router = vi.fn();
    win.addEventListener("popstate", router);
    release();
    await tick();
    navigate("/b", { replace });
    flush();
    expect(win.location.href).toBe("/b");
    expect(history.state).not.toHaveProperty("tnOverlay");
    expect(router).not.toHaveBeenCalled();
  });

  it("pushes an overlay opened during its back() only after the popstate", async () => {
    const { win, back, history, flush, depth } = fakeWindow({ deferred: true });
    openOverlay(vi.fn(), win)();
    await tick();
    const onBack = vi.fn();
    openOverlay(onBack, win);
    flush();
    expect(depth()).toBe(1);
    expect(history.state).toHaveProperty("tnOverlay");
    expect(onBack).not.toHaveBeenCalled();
    history.back();
    flush();
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(depth()).toBe(0);
    expect(back).toHaveBeenCalledTimes(2);
  });
});
