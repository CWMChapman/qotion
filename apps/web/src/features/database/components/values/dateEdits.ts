import type { DateValue, DayKey } from "@tn/core/contracts";
import { addDays, parseTypedDate, parseTypedTime, wallClock, zonedInstant, type ClockTime } from "@tn/core/domain";

/** The start or the end of a date value. */
export type Side = "start" | "end";

/** Text typed into the picker's inputs and not yet written. */
export type Drafts = Partial<Record<`${Side}Day` | `${Side}Time`, string>>;

/** Where an edit happens: `zone` is the viewer's, used when the value names none. */
interface Clock {
  zone: string;
  today: DayKey;
}

/** The time a date gets when "Include time" is turned on. */
const DEFAULT_TIME: ClockTime = { hour: 9, minute: 0 };

export const hasTime = (point: string): boolean => point.includes("T");

export function dayOf(point: string, zone: string): DayKey {
  return hasTime(point) ? wallClock(point, zone).day : point;
}

/** `point` on the day `key`, at the same wall-clock time in `zone`. */
function onDay(point: string, key: DayKey, zone: string): string {
  return hasTime(point) ? zonedInstant(key, wallClock(point, zone), zone) : key;
}

/** Keeps `end >= start`: the side that was not edited follows the edited one. */
function ordered(v: DateValue, edited: Side): DateValue {
  if (v.end === undefined || v.end >= v.start) return v;
  return edited === "start" ? { ...v, end: v.start } : { ...v, start: v.end };
}

/** Puts one side on `key`, keeping times and zone. Moving the start moves the end by as many days. */
export function withDay(value: DateValue | null, { side, key }: { side: Side; key: DayKey }, viewerZone: string): DateValue {
  if (value === null) return { start: key };
  const zone = value.zone ?? viewerZone;
  if (side === "end") return ordered({ ...value, end: onDay(value.end ?? value.start, key, zone) }, "end");
  const next = { ...value, start: onDay(value.start, key, zone) };
  if (value.end === undefined) return next;
  const delta = Math.round((Date.parse(key) - Date.parse(dayOf(value.start, zone))) / 86_400_000);
  return ordered({ ...next, end: onDay(value.end, addDays(dayOf(value.end, zone), delta), zone) }, "start");
}

function withClock(value: DateValue, { side, time }: { side: Side; time: ClockTime }, viewerZone: string): DateValue {
  const point = value[side];
  if (point === undefined || !hasTime(point)) return value;
  const zone = value.zone ?? viewerZone;
  return ordered({ ...value, [side]: zonedInstant(dayOf(point, zone), time, zone) }, side);
}

export function withEndDate(value: DateValue | null, on: boolean, today: DayKey): DateValue {
  const base = value ?? { start: today };
  if (on) return { ...base, end: base.end ?? base.start };
  const next = { ...base };
  delete next.end;
  return next;
}

export function withTime(value: DateValue | null, on: boolean, { zone, today }: Clock): DateValue {
  const base = value ?? { start: today };
  const from = base.zone ?? zone;
  const convert = (point: string): string => {
    if (on) return hasTime(point) ? point : zonedInstant(point, DEFAULT_TIME, zone);
    return dayOf(point, from);
  };
  const next: DateValue = { start: convert(base.start) };
  if (base.end !== undefined) next.end = convert(base.end);
  if (on) next.zone = base.zone ?? zone;
  return next;
}

/** `value` with the typed drafts written into it; `invalid` names the first draft that is not a date or time. */
export function applyDrafts(value: DateValue | null, drafts: Drafts, { zone, today }: Clock): { value: DateValue | null; invalid: keyof Drafts | null } {
  let next = value;
  let invalid: keyof Drafts | null = null;
  for (const side of ["start", "end"] as const) {
    const dayText = drafts[`${side}Day`];
    if (dayText !== undefined) {
      const key = parseTypedDate(dayText, today);
      if (key === null) invalid ??= `${side}Day`;
      else next = withDay(next, { side, key }, zone);
    }
    const timeText = drafts[`${side}Time`];
    if (timeText !== undefined && next !== null) {
      const time = parseTypedTime(timeText);
      if (time === null) invalid ??= `${side}Time`;
      else next = withClock(next, { side, time }, zone);
    }
  }
  return { value: next, invalid };
}

export function sameDate(a: DateValue | null, b: DateValue | null): boolean {
  return a?.start === b?.start && a?.end === b?.end && a?.zone === b?.zone;
}
