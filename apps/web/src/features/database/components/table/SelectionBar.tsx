// The "N selected" bar of a table: bulk property edit, duplicate and move to Trash (Notion).
import { useState } from "react";
import { type CollectionId, type PropertyDefParsed, type PropertyValue, type RowId, isComputedPropertyType } from "@tn/core/contracts";
import { IconCopy, IconTrash } from "../../../../common/ui/index.ts";
import { queryContext } from "../../queryContext.ts";
import { trashRowsWithUndo } from "../../rowTrash.ts";
import { databaseActions } from "../../store.ts";
import { EditableValue } from "../values/EditableValue.tsx";
import "./SelectionBar.css";

export interface SelectionBarProps {
  collectionId: CollectionId;
  cols: readonly PropertyDefParsed[];
  selected: readonly RowId[];
  total: number;
  onSelectAll: () => void;
  onClear: () => void;
}

/** A title, files and computed values are per row: not bulk-editable. */
const isBulkEditable = (def: PropertyDefParsed): boolean =>
  def.type !== "title" && def.type !== "files" && def.type !== "unknown" && !isComputedPropertyType(def.type);

export function SelectionBar({ collectionId, cols, selected, total, onSelectAll, onClear }: SelectionBarProps) {
  // What was last picked here; the rows may differ from one another, so the bar starts empty.
  const [draft, setDraft] = useState<Record<string, PropertyValue>>({});
  const apply = (id: PropertyDefParsed["id"], next: PropertyValue) => {
    setDraft((d) => ({ ...d, [id]: next }));
    for (const rowId of selected) databaseActions.patchRow(rowId, { [id]: next });
  };
  return (
    <div className="selection-bar" role="toolbar" aria-label="Selected rows">
      <span className="selection-count">{selected.length} selected</span>
      {selected.length < total && (
        <button type="button" className="selection-btn" onClick={onSelectAll}>
          Select all
        </button>
      )}
      {cols.filter(isBulkEditable).map((def) => (
        <div key={def.id} className="selection-prop">
          <span className="selection-prop-name">{def.name}</span>
          <EditableValue def={def} value={draft[def.id] ?? null} zone={queryContext().zone} variant="cell" placeholder="Edit" onChange={(next) => apply(def.id, next)} />
        </div>
      ))}
      <button
        type="button"
        className="selection-btn"
        onClick={() => {
          for (const rowId of selected) void databaseActions.duplicateRow(rowId);
          onClear();
        }}
      >
        <IconCopy size={14} /> Duplicate
      </button>
      <button
        type="button"
        className="selection-btn danger"
        onClick={() => {
          trashRowsWithUndo(selected, collectionId);
          onClear();
        }}
      >
        <IconTrash size={14} /> Delete
      </button>
      <button type="button" className="selection-btn" onClick={onClear}>
        Clear
      </button>
    </div>
  );
}
