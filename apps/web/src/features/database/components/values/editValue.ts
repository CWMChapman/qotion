import type { PropertyId, PropertyValue, RowId } from "@tn/core/contracts";
import { undoStack } from "../../../../common/undo/index.ts";
import { databaseActions, databaseStore } from "../../store.ts";

/** One value edit made by the user, taken back by Cmd/Ctrl+Z. `before` is what the value showed, null when empty. */
export function editValue(rowId: RowId, propertyId: PropertyId, { before, next }: { before: PropertyValue; next: PropertyValue }): void {
  const row = databaseStore.getState().rows[rowId];
  databaseActions.patchRow(rowId, { [propertyId]: next });
  // The store left the row alone (refused or unknown), or nothing changed: nothing to undo.
  if (row === undefined || databaseStore.getState().rows[rowId] === row || JSON.stringify(before) === JSON.stringify(next)) return;
  undoStack.push({ label: "Edit property", pageId: rowId, run: () => databaseActions.patchRow(rowId, { [propertyId]: before }) });
}
