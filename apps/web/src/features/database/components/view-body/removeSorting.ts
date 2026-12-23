// "Remove sorting?" answered with remove, shared by the manual reorders of the board, list and table.
import type { RowId, ViewConfigParsed } from "@tn/core/contracts";
import type { Schema } from "@tn/core/domain";
import { type UndoEntry, undoStack } from "../../../../common/undo/index.ts";
import type { DbRef } from "../../selectors.ts";
import { databaseActions } from "../../store.ts";

/**
 * Clears the view's sorts and pushes the undo entry that brings them back, which it returns.
 * `config` is the live one: sorts on deleted properties are not in it and stay saved throughout.
 */
export function removeSorting(viewId: DbRef["viewId"], { config, schema }: { config: ViewConfigParsed; schema: Schema }, pageId: RowId): UndoEntry {
  const hidden = (c: ViewConfigParsed) => c.sorts.filter((s) => !schema.has(s.propertyId));
  databaseActions.updateView(viewId, (c) => ({ ...c, sorts: hidden(c) }));
  const restore: UndoEntry = {
    label: "Remove sorting",
    pageId,
    keepOnRestore: true,
    run: () => databaseActions.updateView(viewId, (c) => ({ ...c, sorts: [...config.sorts, ...hidden(c)] })),
  };
  undoStack.push(restore);
  return restore;
}
