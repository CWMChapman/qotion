import type { DateValue } from "@tn/core/contracts";
import { type DayKey, addDays } from "@tn/core/domain";

/** Moves a date value by the days between `fromDay` and `toDay`, keeping its time of day, end and zone. */
export function shiftToDay(value: DateValue, fromDay: DayKey, toDay: DayKey): DateValue {
  const delta = Math.round((Date.parse(toDay) - Date.parse(fromDay)) / 86_400_000);
  const shift = (point: string): string => `${addDays(point.slice(0, 10), delta)}${point.slice(10)}`;
  return { ...value, start: shift(value.start), ...(value.end === undefined ? {} : { end: shift(value.end) }) };
}
