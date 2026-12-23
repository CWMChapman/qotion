import type { RowId } from "@tn/core/contracts";
import type { QueryRow, Schema } from "@tn/core/domain";
import { useIsMobile } from "../../../../common/layout/useIsMobile.ts";
import { MenuItem, Popover, useAnchor } from "../../../../common/ui/index.ts";
import { rowTitle } from "../view-body/helpers.ts";

export interface NoDateProps {
  rows: QueryRow[];
  schema: Schema;
  propertyName: string;
  onDrag: (rowId: RowId | null) => void;
  onOpen: (rowId: RowId) => void;
}

/** The "No date (n)" button and its list of undated rows, which can be dragged onto a day. */
export function NoDate({ rows, schema, propertyName, onDrag, onOpen }: NoDateProps) {
  const menu = useAnchor();
  // On a phone the list is a sheet over the calendar and a finger cannot drag out of it.
  const mobile = useIsMobile();
  return (
    <>
      <button type="button" className="btn-ghost" onClick={menu.toggle}>
        No date <span className="muted">({rows.length})</span>
      </button>
      {menu.isOpen && (
        <Popover anchor={menu.anchor} onClose={menu.close} width={300} align="end">
          <div className="menu-heading">Pages without a {propertyName}</div>
          {rows.length > 0 && <div className="cal-nodate-hint">{mobile ? "Open a page to add a date" : "Drag to the calendar to add a date"}</div>}
          <div className="menu-scroll">
            {rows.map((row) => (
              <div
                key={row.id}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData("text/plain", row.id);
                  onDrag(row.id);
                }}
                onDragEnd={() => onDrag(null)}
              >
                <MenuItem
                  onSelect={() => {
                    menu.close();
                    onOpen(row.id);
                  }}
                >
                  <span className="cal-nodate-title">{rowTitle(row, schema) || "Untitled"}</span>
                </MenuItem>
              </div>
            ))}
          </div>
        </Popover>
      )}
    </>
  );
}
