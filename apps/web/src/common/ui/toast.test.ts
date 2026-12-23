import { afterEach, describe, expect, it, vi } from "vitest";
import { createToastStore } from "./toast.ts";

describe("toastStore", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows, dismisses, and auto-dismisses toasts", () => {
    vi.useFakeTimers();
    const store = createToastStore();
    const onUndo = vi.fn();
    const id = store.show({ message: "Moved to Trash", action: { label: "Undo", onAction: onUndo }, durationMs: 5000 });
    expect(store.getState()).toHaveLength(1);
    expect(store.getState()[0]?.message).toBe("Moved to Trash");
    expect(store.getState()[0]?.action?.label).toBe("Undo");

    vi.advanceTimersByTime(5000);
    expect(store.getState()).toHaveLength(0);

    const id2 = store.show({ message: "Link copied", durationMs: 0 });
    expect(store.getState()).toHaveLength(1);
    store.dismiss(id2);
    expect(store.getState()).toHaveLength(0);
    expect(id).not.toBe(id2);
  });

  it("pause keeps the remaining time and resume restarts the timer with it", () => {
    vi.useFakeTimers();
    const store = createToastStore();
    const id = store.show({ message: "Moved to Trash", durationMs: 5000 });
    vi.advanceTimersByTime(3000);
    store.pause(id);
    store.pause(id);
    vi.advanceTimersByTime(60_000);
    expect(store.getState()).toHaveLength(1);
    store.resume(id);
    store.resume(id);
    vi.advanceTimersByTime(1999);
    expect(store.getState()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(store.getState()).toHaveLength(0);
  });
});
