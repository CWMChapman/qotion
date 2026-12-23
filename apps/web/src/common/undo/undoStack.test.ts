import { describe, expect, it, vi } from "vitest";
import { createUndoStack, UNDO_LIMIT } from "./undoStack.ts";

describe("undo stack", () => {
  it("undoes newest first, dismisses that toast and caps the history", async () => {
    const dismissed: number[] = [];
    const ran: number[] = [];
    const stack = createUndoStack((id) => dismissed.push(id));
    for (let i = 0; i <= UNDO_LIMIT; i += 1) {
      stack.push({ label: "x", pageId: `p${i}`, toastId: i, run: () => void ran.push(i) });
    }
    while (stack.undoLast() !== null);
    await vi.waitFor(() => expect(ran).toHaveLength(UNDO_LIMIT));
    expect(ran[0]).toBe(UNDO_LIMIT);
    expect(ran.at(-1)).toBe(1);
    expect(dismissed[0]).toBe(UNDO_LIMIT);
  });

  it("never runs an entry twice and drops a page's stale entries, keeping moves on restore", async () => {
    const dismissed: number[] = [];
    const stack = createUndoStack((id) => dismissed.push(id));
    const move = vi.fn();
    const trash = vi.fn();
    stack.push({ label: "move", pageId: "a", run: move, toastId: 1, keepOnRestore: true });
    const undoTrash = stack.push({ label: "trash", pageId: "a", run: trash, toastId: 2 });

    stack.dropFor("a", "restored");
    await undoTrash();
    expect(trash).not.toHaveBeenCalled();
    expect(dismissed).toEqual([2]);

    await stack.undoLast();
    expect(move).toHaveBeenCalledTimes(1);
    expect(stack.undoLast()).toBeNull();
  });
});
