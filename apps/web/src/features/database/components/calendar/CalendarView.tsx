import { useMemo, useState } from "react";
import { type PropertyDefParsed, type PropertyId, type RowId, parseDateValue } from "@tn/core/contracts";
import { type DayKey, type QueryRow, type Schema, addDays, addMonths, dateValueDay, dayKeyInZone, getValue, monthName, weekdayOf } from "@tn/core/domain";
import { useIsMobile } from "../../../../common/layout/useIsMobile.ts";
import { IconChevronLeft, IconChevronRight } from "../../../../common/ui/index.ts";
import { databaseActions, databaseSelectors } from "../../store.ts";
import { useDatabase } from "../../useStore.ts";
import { useNewRow } from "../row-actions/useNewRow.ts";
import { FilteredEmpty } from "../view-body/FilteredEmpty.tsx";
import { newRowProps } from "../view-body/helpers.ts";
import { PropertyPick } from "../view-body/PropertyPick.tsx";
import type { ViewRendererProps } from "../view-body/types.ts";
import { ViewSetup } from "../view-body/ViewSetup.tsx";
import { CalendarAgenda } from "./CalendarAgenda.tsx";
import { CalendarCell } from "./CalendarCell.tsx";
import { shiftToDay } from "./move.ts";
import { NoDate } from "./NoDate.tsx";
import "./CalendarView.css";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

function groupRowsByDay(opts: { rows: readonly QueryRow[]; by: PropertyId; schema: Schema; zone: string }) {
  const { rows, by, schema, zone } = opts;
  const byDay = new Map<DayKey, QueryRow[]>();
  const undated: QueryRow[] = [];
  for (const row of rows) {
    const parsed = parseDateValue(getValue(row, by, schema));
    if (parsed === null) {
      undated.push(row);
      continue;
    }
    const key = dateValueDay(parsed, zone);
    const list = byDay.get(key);
    if (list) list.push(row);
    else byDay.set(key, [row]);
  }
  return { byDay, undated };
}

function buildCalendarGrid(monthKey: DayKey) {
  const year = Number(monthKey.slice(0, 4));
  const monthIndex = Number(monthKey.slice(5, 7)) - 1;
  const firstDow = weekdayOf(monthKey);
  const gridStart = addDays(monthKey, -firstDow);
  const nextMonth = addMonths(monthKey, 1);
  const daysInMonth = Number(addDays(nextMonth, -1).slice(8, 10));
  const weeks = Math.ceil((firstDow + daysInMonth) / 7);
  const days = Array.from({ length: weeks * 7 }, (_, i) => addDays(gridStart, i));
  return { year, monthIndex, weeks, days };
}

/** Monthly calendar view with zone-aware day placement, undated popover, and drag-to-reschedule. */
export function CalendarView({ dbRef, config, schema, ctx, onOpen }: ViewRendererProps) {
  const rows = useDatabase((s) => databaseSelectors.viewRows(s, dbRef, ctx));
  const today = dayKeyInZone(ctx.now, ctx.zone);
  const [monthKey, setMonthKey] = useState<DayKey>(() => `${today.slice(0, 7)}-01`);
  // The phone agenda's tapped day.
  const [picked, setPicked] = useState<DayKey | null>(null);
  const [dragId, setDragId] = useState<RowId | null>(null);
  const [over, setOver] = useState<DayKey | null>(null);
  const newRow = useNewRow(dbRef);
  const quick = useDatabase((s) => s.local[dbRef.viewId]?.quick);
  const mobile = useIsMobile();

  // A deleted (or retyped) date property counts as unset.
  const by = config.calendarBy !== undefined && schema.get(config.calendarBy)?.type === "date" ? config.calendarBy : undefined;
  const { byDay, undated } = useMemo(
    () => (by === undefined ? { byDay: new Map<DayKey, QueryRow[]>(), undated: [] } : groupRowsByDay({ rows, by, schema, zone: ctx.zone })),
    [rows, by, schema, ctx.zone],
  );

  const pickDate = (id: PropertyId) => databaseActions.updateView(dbRef.viewId, (c) => ({ ...c, calendarBy: id }));
  if (by === undefined) {
    return (
      <ViewSetup
        message="Pick a date property to show the calendar"
        collectionId={dbRef.collectionId}
        schema={schema}
        types={["date"]}
        add={{ label: "Add a date property", name: "Date" }}
        onPick={pickDate}
      />
    );
  }

  const byName = schema.get(by)?.name ?? "date";
  const cardProps = config.visible
    .map((id) => schema.get(id))
    .filter((p): p is PropertyDefParsed => p !== undefined && p.type !== "title");
  const { year, monthIndex, weeks, days } = buildCalendarGrid(monthKey);
  const monthPrefix = monthKey.slice(0, 7);

  const selectDay = (day: DayKey) => {
    setPicked(day);
    setMonthKey(`${day.slice(0, 7)}-01`);
  };
  const handleDrag = (rowId: RowId | null) => {
    setDragId(rowId);
    if (rowId === null) setOver(null);
  };
  const drop = (day: DayKey) => {
    const row = rows.find((r) => r.id === dragId);
    setDragId(null);
    setOver(null);
    if (row === undefined) return;
    const value = parseDateValue(getValue(row, by, schema));
    if (value === null) return databaseActions.patchRow(row.id, { [by]: { start: day } });
    const from = dateValueDay(value, ctx.zone);
    if (from !== day) databaseActions.patchRow(row.id, { [by]: shiftToDay(value, from, day) });
  };

  const createOn = (key: DayKey, button: HTMLElement) => newRow.create(newRowProps({ config, schema, ctx }, { [by]: { start: key } }, quick), button);

  return (
    <div className="calendar">
      <div className="cal-bar">
        <div className="cal-title">
          {monthName(monthIndex)} {year}
        </div>
        <div className="cal-by">
          <span className="cal-by-label">Show calendar by:</span>
          <PropertyPick label={byName} options={[...schema.values()].filter((p) => p.type === "date")} onPick={pickDate} />
        </div>
        <div className="cal-nav">
          <NoDate rows={undated} schema={schema} propertyName={byName} onDrag={handleDrag} onOpen={onOpen} />
          <button type="button" className="icon-btn" aria-label="Previous month" onClick={() => setMonthKey(addMonths(monthKey, -1))}>
            <IconChevronLeft size={14} />
          </button>
          <button type="button" className="btn-ghost" onClick={() => selectDay(today)}>
            Today
          </button>
          <button type="button" className="icon-btn" aria-label="Next month" onClick={() => setMonthKey(addMonths(monthKey, 1))}>
            <IconChevronRight size={14} />
          </button>
        </div>
      </div>
      {rows.length === 0 && <FilteredEmpty dbRef={dbRef} config={config} />}
      <div className="cal-grid-wrap">
        <div className="cal-weekdays">
          {WEEKDAYS.map((w) => (
            <div key={w}>{w}</div>
          ))}
        </div>
        {mobile ? (
          <CalendarAgenda
            month={{ prefix: monthPrefix, days, today, picked }}
            byDay={byDay}
            view={{ dbRef, schema, cardProps, editingId: newRow.editingId }}
            handlers={{ onSelect: selectDay, onOpen, onNew: createOn, onEditDone: newRow.done }}
          />
        ) : (
          <div className="cal-grid" style={{ gridTemplateRows: `repeat(${weeks}, minmax(124px, auto))` }}>
            {days.map((key) => (
              <CalendarCell
                key={key}
                dayKey={key}
                monthPrefix={monthPrefix}
                today={today}
                items={byDay.get(key) ?? []}
                view={{ dbRef, schema, cardProps, by, zone: ctx.zone, isOver: over === key, editingId: newRow.editingId }}
                handlers={{
                  onDragOver: () => {
                    if (over !== key) setOver(key);
                  },
                  onDrop: () => drop(key),
                  onDrag: handleDrag,
                  onOpen,
                  onNew: (button) => createOn(key, button),
                  onEditDone: newRow.done,
                }}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
