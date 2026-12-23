// Move a row to Trash as an undoable action: the toast's Undo and Cmd/Ctrl+Z take back the same entry.
import type { CollectionId, RowId } from "@tn/core/contracts";
import { undoStack, type UndoEntry } from "../../common/undo/index.ts";
import { toastStore } from "../../common/ui/index.ts";
import { databaseActions, databaseStore } from "./store.ts";

/** Resolves once the trash write has answered: false when it failed and the row was put back. */
function trashSettled(rowId: RowId): Promise<boolean> {
  return new Promise((resolve) => {
    let unsubscribe: (() => void) | null = null;
    const check = (): void => {
      const { pending, trashedRows } = databaseStore.getState();
      if (Object.values(pending).some((p) => p.before.t === "trash" && p.before.row.id === rowId)) return;
      unsubscribe?.();
      resolve(rowId in trashedRows);
    };
    unsubscribe = databaseStore.subscribe(check);
    check();
  });
}

export function trashRowWithUndo(rowId: RowId, collectionId: CollectionId): void {
  databaseActions.trashRow(rowId);
  // The store ignores a row it does not hold: nothing was trashed, so there is nothing to undo.
  if (!(rowId in databaseStore.getState().trashedRows)) return;
  const settled = trashSettled(rowId);
  // Pushed before the server answers: the row is already gone, so Cmd+Z must mean this trash.
  const entry: UndoEntry = {
    label: "Move to Trash",
    pageId: rowId,
    run: async () => {
      if (await settled) await databaseActions.restoreRow(rowId, collectionId);
    },
  };
  const undo = undoStack.push(entry);
  entry.toastId = toastStore.show({ message: "Moved to Trash", action: { label: "Undo", onAction: undo } });
  void settled.then((ok) => {
    if (!ok) undoStack.remove(entry);
  });
}

/** Bulk delete: one toast and one undo step for all the rows. */
export function trashRowsWithUndo(rowIds: readonly RowId[], collectionId: CollectionId): void {
  const trashed = rowIds.filter((rowId) => {
    databaseActions.trashRow(rowId);
    return rowId in databaseStore.getState().trashedRows;
  });
  const [first] = trashed;
  if (first === undefined) return;
  const settled = Promise.all(trashed.map(async (rowId) => ((await trashSettled(rowId)) ? rowId : null)));
  const entry: UndoEntry = {
    label: "Move to Trash",
    pageId: first,
    run: async () => {
      for (const rowId of await settled) if (rowId !== null) await databaseActions.restoreRow(rowId, collectionId);
    },
  };
  const undo = undoStack.push(entry);
  entry.toastId = toastStore.show({ message: `Moved ${trashed.length} pages to Trash`, action: { label: "Undo", onAction: undo } });
}
