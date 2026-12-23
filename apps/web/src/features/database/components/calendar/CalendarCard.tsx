import { useRef } from "react";
import { type PropertyDefParsed, type PropertyId, type RowId, parseDateValue } from "@tn/core/contracts";
import { type QueryRow, type Schema, getValue } from "@tn/core/domain";
import { useLongPress } from "../../../../common/layout/useLongPress.ts";
import { type AnchorPoint, IconMore } from "../../../../common/ui/index.ts";
import type { DbRef } from "../../selectors.ts";
import { usePeekedMark } from "../view-body/usePeekedMark.ts";
import { RowIcon } from "../row-actions/RowIcon.tsx";
import { RowTitleInput } from "../row-actions/RowTitleInput.tsx";
import { BoundValue } from "../values/BoundValue.tsx";
import { rowTitle, visibleCardProps } from "../view-body/helpers.ts";

export interface CalendarCardProps {
  row: QueryRow;
  view: { dbRef: DbRef; schema: Schema; cardProps: PropertyDefParsed[]; by: PropertyId; zone: string };
  handlers: { onDrag: (rowId: RowId | null) => void; onOpen: (rowId: RowId) => void };
  onMenu: (menu: { rowId: RowId; anchor: HTMLElement | null; point: AnchorPoint | null }) => void;
  /** Set on a just-created card: its title is an input until this is called. */
  onEditDone?: () => void;
}

/** "6:00 PM" for a date with a time, in the value's own zone if it has one; null for a date-only value. */
function timeOfDay(raw: unknown, zone: string): string | null {
  const value = parseDateValue(raw);
  if (value === null || !value.start.includes("T")) return null;
  const format = new Intl.DateTimeFormat("en-US", { timeZone: value.zone ?? zone, hour: "numeric", minute: "2-digit", hour12: true });
  return format.format(new Date(value.start));
}

/** One draggable row card inside a calendar day. */
export function CalendarCard({ row, view, handlers, onMenu, onEditDone }: CalendarCardProps) {
  const { dbRef, schema, cardProps } = view;
  const time = timeOfDay(getValue(row, view.by, schema), view.zone);
  const card = useRef<HTMLDivElement>(null);
  const peeked = usePeekedMark(row.id, card);
  const title = rowTitle(row, schema);
  // Touch screens that show the month grid hide the "…" button, and iOS raises no contextmenu.
  const longPress = useLongPress(card, () => onMenu({ rowId: row.id, anchor: card.current, point: null }));
  return (
    <div
      ref={card}
      className={`cal-card${peeked ? " is-peeked" : ""}`}
      title={title || undefined}
      draggable={onEditDone === undefined}
      onDragStart={(e) => {
        e.dataTransfer.setData("text/plain", row.id);
        handlers.onDrag(row.id);
      }}
      onDragEnd={() => handlers.onDrag(null)}
      onClick={() => handlers.onOpen(row.id)}
      tabIndex={0}
      onKeyDown={(e) => {
        // Keys from the card's own controls (menu button, title input) are theirs.
        if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        handlers.onOpen(row.id);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        longPress.onContextMenu(e);
        onMenu({ rowId: row.id, anchor: null, point: { x: e.clientX, y: e.clientY } });
      }}
    >
      <div className="cal-card-head">
        <div className="cal-card-main">
          <div className="cal-card-title">
            <RowIcon rowId={row.id} />
            <span className="cal-card-name">
              {onEditDone !== undefined ? (
                <RowTitleInput dbRef={dbRef} rowId={row.id} onDone={onEditDone} />
              ) : (
                title || <span className="placeholder">Untitled</span>
              )}
            </span>
          </div>
          {time !== null && <span className="cal-card-time">{time}</span>}
        </div>
        <button
          type="button"
          className="cal-card-menu"
          aria-label="Card actions"
          title="Card actions"
          onClick={(e) => {
            e.stopPropagation();
            onMenu({ rowId: row.id, anchor: e.currentTarget, point: null });
          }}
        >
          <IconMore size={12} />
        </button>
      </div>
      {visibleCardProps(row, cardProps, schema).map((prop) => (
        <div key={prop.id} className="cal-card-prop">
          <BoundValue dbRef={dbRef} rowId={row.id} propertyId={prop.id} variant="card" />
        </div>
      ))}
    </div>
  );
}
