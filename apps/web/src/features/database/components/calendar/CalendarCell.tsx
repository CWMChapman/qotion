import { useState } from "react";
import type { PropertyDefParsed, PropertyId, RowId } from "@tn/core/contracts";
import { type DayKey, type QueryRow, type Schema, monthName, weekdayOf } from "@tn/core/domain";
import { type AnchorPoint, IconPlus } from "../../../../common/ui/index.ts";
import type { DbRef } from "../../selectors.ts";
import { RowActionMenu } from "../row-actions/RowActionMenu.tsx";
import { CalendarCard } from "./CalendarCard.tsx";

export interface CalendarCellProps {
  dayKey: DayKey;
  monthPrefix: string;
  today: DayKey;
  items: QueryRow[];
  view: {
    dbRef: DbRef;
    schema: Schema;
    cardProps: PropertyDefParsed[];
    by: PropertyId;
    zone: string;
    isOver: boolean;
    editingId: RowId | null;
  };
  handlers: {
    onDragOver: () => void;
    onDrop: () => void;
    onDrag: (rowId: RowId | null) => void;
    onOpen: (rowId: RowId) => void;
    onNew: (button: HTMLElement) => void;
    onEditDone: () => void;
  };
}

/** Single day cell in the monthly calendar grid, supporting card drag-and-drop and day creation. */
export function CalendarCell({ dayKey, monthPrefix, today, items, view, handlers }: CalendarCellProps) {
  const { dbRef, isOver } = view;
  const [menuState, setMenuState] = useState<{ rowId: RowId; anchor: HTMLElement | null; point: AnchorPoint | null } | null>(null);
  const dow = weekdayOf(dayKey);
  const out = !dayKey.startsWith(monthPrefix);
  const weekend = dow === 0 || dow === 6;
  const dayNum = Number(dayKey.slice(8, 10));
  const monthNum = Number(dayKey.slice(5, 7));
  const dayLabel = dayNum === 1 ? `${monthName(monthNum - 1).slice(0, 3)} 1` : String(dayNum);

  return (
    <div
      className={`cal-day${out ? " out" : ""}${isOver ? " drop-target" : ""}${weekend ? " weekend" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        handlers.onDragOver();
      }}
      onDrop={(e) => {
        e.preventDefault();
        handlers.onDrop();
      }}
    >
      <div className="cal-day-head">
        <button type="button" className="cal-add" aria-label="New page on this day" onClick={(e) => handlers.onNew(e.currentTarget)}>
          <IconPlus size={12} />
        </button>
        <span className={`cal-num${dayKey === today ? " today" : ""}`}>{dayLabel}</span>
      </div>
      {items.map((row) => (
        <CalendarCard
          key={row.id}
          row={row}
          view={view}
          handlers={handlers}
          onMenu={setMenuState}
          onEditDone={row.id === view.editingId ? handlers.onEditDone : undefined}
        />
      ))}
      {menuState !== null && (
        <RowActionMenu
          collectionId={dbRef.collectionId}
          rowId={menuState.rowId}
          anchor={menuState.anchor}
          point={menuState.point}
          onOpenPeek={handlers.onOpen}
          onClose={() => setMenuState(null)}
        />
      )}
    </div>
  );
}
