import type { PropertyDefParsed, RowId } from "@tn/core/contracts";
import { type DayKey, type QueryRow, type Schema, getValue, monthName } from "@tn/core/domain";
import { IconPlus } from "../../../../common/ui/index.ts";
import type { DbRef } from "../../selectors.ts";
import { RowIcon } from "../row-actions/RowIcon.tsx";
import { RowTitleInput } from "../row-actions/RowTitleInput.tsx";
import { BoundValue } from "../values/BoundValue.tsx";
import { rowTitle, visibleCardProps } from "../view-body/helpers.ts";
import "../values/Pill.css";
import "./CalendarAgenda.css";

const MAX_DOTS = 3;
const MAX_PILLS = 2;

export interface CalendarAgendaProps {
  month: { prefix: string; days: DayKey[]; today: DayKey; picked: DayKey | null };
  byDay: Map<DayKey, QueryRow[]>;
  view: { dbRef: DbRef; schema: Schema; cardProps: PropertyDefParsed[]; editingId: RowId | null };
  handlers: {
    onSelect: (day: DayKey) => void;
    onOpen: (rowId: RowId) => void;
    onNew: (day: DayKey, button: HTMLElement) => void;
    onEditDone: () => void;
  };
}

const dayName = (key: DayKey): string => `${monthName(Number(key.slice(5, 7)) - 1).slice(0, 3)} ${Number(key.slice(8, 10))}`;

/** The colour of a row's status, for its dot in the month grid. */
function dotColor(row: QueryRow, schema: Schema): string {
  for (const def of schema.values()) {
    if (def.type !== "status") continue;
    const value = getValue(row, def.id, schema);
    return def.config.options.find((o) => o.id === value)?.color ?? "default";
  }
  return "default";
}

/** The phone calendar: a compact month of dots, and the rows of the selected day listed below it. */
export function CalendarAgenda({ month, byDay, view, handlers }: CalendarAgendaProps) {
  const { prefix, days, today, picked } = month;
  // Changing the month moves the selection: to today if it is there, else to the first.
  const selected = picked?.startsWith(prefix) ? picked : today.startsWith(prefix) ? today : `${prefix}-01`;

  return (
    <>
      <div className="cal-mini">
        {days.map((key) => {
          const items = byDay.get(key) ?? [];
          return (
            <button
              key={key}
              type="button"
              className={`cal-mini-day${key.startsWith(prefix) ? "" : " out"}`}
              aria-label={dayName(key)}
              aria-pressed={key === selected}
              onClick={() => handlers.onSelect(key)}
            >
              <span className={`cal-num${key === today ? " today" : ""}`}>{Number(key.slice(8, 10))}</span>
              <span className="cal-dots">
                {items.slice(0, MAX_DOTS).map((row) => (
                  <span key={row.id} className={`cal-dot status-dot--${dotColor(row, view.schema)}`} />
                ))}
                {items.length > MAX_DOTS && <span className="cal-more">+{items.length - MAX_DOTS}</span>}
              </span>
            </button>
          );
        })}
      </div>
      <div className="cal-agenda">
        {(byDay.get(selected) ?? []).map((row) => (
          <AgendaRow key={row.id} row={row} view={view} handlers={handlers} />
        ))}
        <button type="button" className="cal-agenda-new" onClick={(e) => handlers.onNew(selected, e.currentTarget)}>
          <IconPlus size={16} /> New on {dayName(selected)}
        </button>
      </div>
    </>
  );
}

function AgendaRow({ row, view, handlers }: { row: QueryRow } & Pick<CalendarAgendaProps, "view" | "handlers">) {
  const { dbRef, schema, cardProps, editingId } = view;
  const editing = row.id === editingId;
  const pills = visibleCardProps(row, cardProps, schema).slice(0, MAX_PILLS);
  return (
    <div
      className="cal-agenda-row"
      role="button"
      tabIndex={0}
      onClick={() => handlers.onOpen(row.id)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        handlers.onOpen(row.id);
      }}
    >
      <RowIcon rowId={row.id} />
      <div className="cal-agenda-main">
        <div className="cal-agenda-title">
          {editing ? (
            <RowTitleInput dbRef={dbRef} rowId={row.id} onDone={handlers.onEditDone} />
          ) : (
            rowTitle(row, schema) || <span className="placeholder">Untitled</span>
          )}
        </div>
        {pills.length > 0 && (
          <div className="cal-agenda-pills">
            {pills.map((prop) => (
              <BoundValue key={prop.id} dbRef={dbRef} rowId={row.id} propertyId={prop.id} variant="card" />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
