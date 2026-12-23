import { useEffect, useRef, useState } from "react";
import { type DateValue, type DayKey } from "@tn/core/contracts";
import { addDays, addMonths, dateValueDay, dayKeyInZone, monthName, weekdayOf } from "@tn/core/domain";
import { IconChevronLeft, IconChevronRight, Popover, useSheetMode } from "../../../../common/ui/index.ts";
import { applyDrafts, dayOf, hasTime, sameDate, withDay, withEndDate, withTime, type Drafts, type Side } from "./dateEdits.ts";
import { DateInputs, DateToggles } from "./DateTimeFields.tsx";
import "./DatePicker.css";

export interface DatePickerProps {
  value: DateValue | null;
  zone: string;
  /** `null` clears the date. Picking a day keeps the stored time, end date and zone. */
  onPick: (v: DateValue | null) => void;
  onClose: () => void;
  anchor: HTMLElement | null;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** The narrow desktop popover, as Notion's. */
const WEEKDAYS_SHORT = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

/** First day of the month containing `key`, as a day key. */
function monthStart(key: DayKey): DayKey {
  return `${key.slice(0, 7)}-01`;
}

/** Six weeks of day keys starting on the Sunday on or before the 1st of `first`. */
function calendarGrid(first: DayKey): DayKey[] {
  const start = addDays(first, -weekdayOf(first));
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

/** Calendar popover for a date property. The grid is domain date arithmetic in the given zone. */
export function DatePicker({ value, zone, onPick, onClose, anchor }: DatePickerProps) {
  const selected = value ? dateValueDay(value, zone) : null;
  const selectedEnd = value?.end === undefined ? null : dayOf(value.end, value.zone ?? zone);
  const today = dayKeyInZone(new Date(), zone);
  const clock = { zone, today };
  const [month, setMonth] = useState<DayKey>(() => monthStart(selected ?? today));
  const [drafts, setDrafts] = useState<Drafts>({});
  const [invalid, setInvalid] = useState<keyof Drafts | null>(null);
  const [side, setSide] = useState<Side>("start");
  const input = useRef<HTMLInputElement>(null);
  const days = calendarGrid(month);
  const weekdays = useSheetMode() ? WEEKDAYS : WEEKDAYS_SHORT;

  // Every edit goes through here: one write per change, typed text included.
  const write = (next: DateValue | null) => {
    setDrafts({});
    setInvalid(null);
    if (!sameDate(next, value)) onPick(next);
  };
  const typed = () => applyDrafts(value, drafts, clock);

  const choose = (key: DayKey) => {
    const next = withDay(typed().value, { side, key }, zone);
    write(next);
    // A plain date is done in one click; a range or a time is still being edited.
    if (next.end === undefined && !hasTime(next.start)) onClose();
  };

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  // Closing from outside keeps typed dates and times; text that is neither is dropped.
  const dismiss = () => {
    write(typed().value);
    onClose();
  };

  const enter = () => {
    const result = typed();
    if (result.invalid !== null) return setInvalid(result.invalid);
    write(result.value);
    onClose();
  };

  const fields = (which: Side) => (
    <DateInputs
      value={value}
      side={which}
      zone={zone}
      drafts={drafts}
      invalid={invalid}
      inputRef={which === "start" ? input : undefined}
      onDraft={(field, text) => {
        setDrafts((d) => ({ ...d, [field]: text }));
        setInvalid(null);
      }}
      onFocus={setSide}
      onEnter={enter}
    />
  );

  return (
    <Popover anchor={anchor} onClose={dismiss} width={252} className="date-picker">
      {fields("start")}
      {value?.end !== undefined && fields("end")}
      {invalid !== null && (
        <div role="alert" className="dp-error">
          {invalid.endsWith("Time") ? "Not a valid time" : "Not a valid date"}
        </div>
      )}
      <div className="dp-head">
        <span className="dp-month">
          {monthName(Number(month.slice(5, 7)) - 1).slice(0, 3)} {month.slice(0, 4)}
        </span>
        <button type="button" className="dp-today" onClick={() => setMonth(monthStart(today))}>
          Today
        </button>
        <button type="button" className="icon-btn" aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}>
          <IconChevronLeft size={14} />
        </button>
        <button type="button" className="icon-btn" aria-label="Next month" onClick={() => setMonth(addMonths(month, 1))}>
          <IconChevronRight size={14} />
        </button>
      </div>
      <div className="dp-grid">
        {weekdays.map((w) => (
          <span key={w} className="dp-wd">
            {w}
          </span>
        ))}
        {days.map((key) => {
          const outside = key.slice(0, 7) !== month.slice(0, 7);
          const cls = ["dp-day", outside ? "out" : "", key === today ? "today" : "", key === selected || key === selectedEnd ? "sel" : ""].filter(Boolean).join(" ");
          return (
            <button type="button" key={key} className={cls} onClick={() => choose(key)}>
              {Number(key.slice(8, 10))}
            </button>
          );
        })}
      </div>
      <div className="menu-sep" />
      <DateToggles
        value={value}
        onEndDate={(on) => {
          write(withEndDate(typed().value, on, today));
          setSide(on ? "end" : "start");
        }}
        onTime={(on) => write(withTime(typed().value, on, clock))}
      />
      <button
        type="button"
        className="menu-item"
        onClick={() => {
          onPick(null);
          onClose();
        }}
      >
        Clear
      </button>
    </Popover>
  );
}

