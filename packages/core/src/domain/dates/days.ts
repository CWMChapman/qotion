import type { DateValue, RowId, UserId } from "@tn/core/contracts";

/** Calendar day key in "YYYY-MM-DD" format. */
export type DayKey = string;

/** Context for resolving relative date tokens without reading the system clock. */
export interface DayContext {
  now: Date;
  zone: string;
}

/** Context for resolving relative date ranges with a configured week start day. */
export interface QueryContext extends DayContext {
  weekStart: 0 | 1;
  /** The viewer, for "is me" person filters. */
  me?: UserId;
  /** Member display names, for sorting and describing people. */
  people?: ReadonlyMap<UserId, string>;
  /** Titles of the pages relation values name, for sorting and describing; unreadable ones are absent. */
  related?: ReadonlyMap<RowId, string>;
}

const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;

const dayFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getDayFormatter(zone: string): Intl.DateTimeFormat {
  let fmt = dayFormatterCache.get(zone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    dayFormatterCache.set(zone, fmt);
  }
  return fmt;
}

/** Return `preferred` if accepted by `Intl.DateTimeFormat`, otherwise `fallback`. */
export function resolveZone(preferred: string | undefined, fallback: string): string {
  if (!preferred) {
    return fallback;
  }
  try {
    getDayFormatter(preferred);
    return preferred;
  } catch {
    return fallback;
  }
}

/** Parse a "YYYY-MM-DD" day key into numeric year, 1-based month, and day. */
export function parseDayParts(key: DayKey): { year: number; month: number; day: number } {
  const year = Number(key.slice(0, 4));
  const month = Number(key.slice(5, 7));
  const day = Number(key.slice(8, 10));
  return { year, month, day };
}

function formatUtcDay(d: Date): DayKey {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Return the "YYYY-MM-DD" calendar day of `instant` in the given IANA time zone. */
export function dayKeyInZone(instant: Date, zone: string): DayKey {
  const parts = getDayFormatter(zone).formatToParts(instant);
  let year = "";
  let month = "";
  let day = "";
  for (const part of parts) {
    if (part.type === "year") year = part.value;
    else if (part.type === "month") month = part.value;
    else if (part.type === "day") day = part.value;
  }
  return `${year}-${month}-${day}`;
}

/** Add `n` calendar days to `key` using UTC calendar arithmetic. */
export function addDays(key: DayKey, n: number): DayKey {
  const { year, month, day } = parseDayParts(key);
  const d = new Date(Date.UTC(year, month - 1, day + n));
  return formatUtcDay(d);
}

/** Add `n` calendar months to `key`, clamping to the last day of the target month. */
export function addMonths(key: DayKey, n: number): DayKey {
  const { year, month, day } = parseDayParts(key);
  const first = new Date(Date.UTC(year, month - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(day, last));
  return formatUtcDay(first);
}

/** Return the day of week (0 = Sunday .. 6 = Saturday) for `key`. */
export function weekdayOf(key: DayKey): 0 | 1 | 2 | 3 | 4 | 5 | 6 {
  const { year, month, day } = parseDayParts(key);
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return WEEKDAYS[dow] ?? 0;
}

/** Resolve the start day key of a `DateValue` (date-only as itself, instant in `v.zone ?? zone`). */
export function dateValueDay(v: DateValue, zone: string): DayKey {
  if (!v.start.includes("T")) {
    return v.start;
  }
  return dayKeyInZone(new Date(v.start), resolveZone(v.zone, zone));
}
