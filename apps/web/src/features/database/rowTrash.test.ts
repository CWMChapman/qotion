import { CollectionId, RowId } from "@tn/core/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { undoStack } from "../../common/undo/index.ts";
import { toastStore } from "../../common/ui/index.ts";
import { trashRowWithUndo } from "./rowTrash.ts";

const fake = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const state = { pending: {} as Record<string, unknown>, trashedRows: {} as Record<string, string> };
  return {
    state,
    listeners,
    restoreRow: vi.fn(async () => true),
    trashRow: vi.fn((id: string) => {
      state.trashedRows = { [id]: "c" };
      state.pending = { m: { before: { t: "trash", row: { id } } } };
    }),
    /** The server's answer to the trash write. */
    answer(ok: boolean): void {
      state.pending = {};
      if (!ok) state.trashedRows = {};
      listeners.forEach((l) => l());
    },
  };
});

vi.mock("./store.ts", () => ({
  databaseActions: { trashRow: fake.trashRow, restoreRow: fake.restoreRow },
  databaseStore: {
    getState: () => fake.state,
    subscribe: (l: () => void) => (fake.listeners.add(l), () => void fake.listeners.delete(l)),
  },
}));

const ROW = RowId.parse("01900000-0000-7000-8000-000000000001");
const C = CollectionId.parse("01900000-0000-7000-8000-000000000002");
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("trashRowWithUndo", () => {
  beforeEach(() => {
    undoStack.clear();
    toastStore.clear();
    fake.restoreRow.mockClear();
    fake.state.pending = {};
    fake.state.trashedRows = {};
  });

  it("pushes one entry; the toast's Undo restores once and leaves Cmd+Z nothing", async () => {
    trashRowWithUndo(ROW, C);
    fake.answer(true);
    await toastStore.getState()[0]?.action?.onAction();
    expect(fake.restoreRow).toHaveBeenCalledExactlyOnceWith(ROW, C);
    expect(undoStack.undoLast()).toBeNull();
    expect(toastStore.getState()).toHaveLength(0);
  });

  it("undoLast before the server answers waits, then restores once and closes the toast", async () => {
    trashRowWithUndo(ROW, C);
    const action = toastStore.getState()[0]?.action;
    const undone = undoStack.undoLast();
    await settle();
    expect(fake.restoreRow).not.toHaveBeenCalled();
    fake.answer(true);
    await undone;
    await action?.onAction();
    expect(fake.restoreRow).toHaveBeenCalledTimes(1);
    expect(toastStore.getState()).toHaveLength(0);
    expect(undoStack.undoLast()).toBeNull();
  });

  it("drops the entry when the trash write fails", async () => {
    trashRowWithUndo(ROW, C);
    fake.answer(false);
    await settle();
    expect(undoStack.undoLast()).toBeNull();
    expect(fake.restoreRow).not.toHaveBeenCalled();
    expect(fake.listeners.size).toBe(0);
  });
});
