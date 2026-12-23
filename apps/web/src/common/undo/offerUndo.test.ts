import { afterEach, describe, expect, it, vi } from "vitest";
import { toastStore } from "../ui/index.ts";
import { offerUndo, trashMessage } from "./offerUndo.ts";
import { undoStack } from "./undoStack.ts";

afterEach(() => {
  undoStack.clear();
  toastStore.clear();
});

describe("offerUndo", () => {
  it("words the trash toast, with Untitled for an empty title", () => {
    expect(trashMessage("Plan")).toBe("Moved “Plan” to Trash");
    expect(trashMessage("")).toBe("Moved “Untitled” to Trash");
  });

  it("pushes in order and keeps one toast, whose Undo and undoLast run the same entry once", async () => {
    const first = vi.fn();
    const second = vi.fn();
    offerUndo({ pageId: "a", message: "first", run: first });
    offerUndo({ pageId: "b", message: "second", run: second });
    expect(toastStore.getState().map((toast) => toast.message)).toEqual(["second"]);

    const action = toastStore.getState()[0]?.action;
    await action?.onAction();
    await action?.onAction();
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    expect(toastStore.getState()).toEqual([]);
    await undoStack.undoLast();
    expect(first).toHaveBeenCalledTimes(1);
    expect(undoStack.undoLast()).toBeNull();
  });

  it("drops the entry of a write that failed", async () => {
    const run = vi.fn();
    offerUndo({ pageId: "a", message: "gone", run, settled: Promise.resolve(false) });
    await Promise.resolve();
    expect(undoStack.undoLast()).toBeNull();
    expect(toastStore.getState()).toEqual([]);
  });
});
