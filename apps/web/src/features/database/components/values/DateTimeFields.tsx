import type { Ref } from "react";
import type { DateValue } from "@tn/core/contracts";
import { formatDate, formatTypedTime, wallClock } from "@tn/core/domain";
import { dayOf, hasTime, type Drafts, type Side } from "./dateEdits.ts";

interface DateInputsProps {
  value: DateValue | null;
  side: Side;
  zone: string;
  drafts: Drafts;
  invalid: keyof Drafts | null;
  inputRef?: Ref<HTMLInputElement>;
  onDraft: (field: keyof Drafts, text: string) => void;
  onFocus: (side: Side) => void;
  onEnter: () => void;
}

/** The date input of one side, with a time input beside it when the value carries a time. */
export function DateInputs({ value, side, zone, drafts, invalid, inputRef, onDraft, onFocus, onEnter }: DateInputsProps) {
  const point = value?.[side];
  const shownZone = value?.zone ?? zone;
  const label = side === "start" ? "Start" : "End";
  const input = (field: keyof Drafts, name: string, shown: string) => (
    <input
      ref={field === `${side}Day` ? inputRef : undefined}
      className={field === `${side}Day` ? "date-input" : "date-input date-input--time"}
      aria-label={name}
      value={drafts[field] ?? shown}
      placeholder={field === "startDay" ? "Type a date…" : undefined}
      aria-invalid={invalid === field}
      onFocus={() => onFocus(side)}
      onChange={(e) => onDraft(field, e.target.value)}
      onKeyDown={(e) => {
        if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
        e.preventDefault();
        onEnter();
      }}
    />
  );
  return (
    <div className="date-input-wrap">
      {input(`${side}Day`, `${label} date`, point === undefined ? "" : formatDate({ start: dayOf(point, shownZone) }, { zone: shownZone }))}
      {point !== undefined && hasTime(point) && input(`${side}Time`, `${label} time`, formatTypedTime(wallClock(point, shownZone)))}
    </div>
  );
}

interface DateTogglesProps {
  value: DateValue | null;
  onEndDate: (on: boolean) => void;
  onTime: (on: boolean) => void;
}

/** Notion's "End date" and "Include time" rows under the calendar. */
export function DateToggles({ value, onEndDate, onTime }: DateTogglesProps) {
  const row = (label: string, checked: boolean, toggle: (on: boolean) => void) => (
    <button type="button" role="switch" aria-checked={checked} className="menu-item" onClick={() => toggle(!checked)}>
      <span>{label}</span>
      <span className="dp-switch" aria-hidden="true" />
    </button>
  );
  return (
    <div className="dp-toggles">
      {row("End date", value?.end !== undefined, onEndDate)}
      {row("Include time", value !== null && hasTime(value.start), onTime)}
    </div>
  );
}
