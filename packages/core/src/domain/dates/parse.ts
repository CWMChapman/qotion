import { addDays, dayKeyInZone, parseDayParts, weekdayOf, type DayKey } from "./days.ts";
import { monthName } from "./format.ts";

const WEEKDAY_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const OFFSETS: ReadonlyMap<string, number> = new Map([
  ["today", 0],
  ["tomorrow", 1],
  ["yesterday", -1],
]);

/** 1-based month for a name or its prefix of three letters or more ("dec", "sept", "December"), else 0. */
function monthOf(word: string): number {
  if (word.length < 3) return 0;
  for (let m = 0; m < 12; m++) {
    if (monthName(m).toLowerCase().startsWith(word)) return m + 1;
  }
  return 0;
}

/** The day key, or null when no such calendar day exists or the year is not four digits. */
function dayKey(year: number, month: number, day: number): DayKey | null {
  if (year < 1000 || year > 9999 || month < 1 || month > 12) return null;
  const length = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day < 1 || day > length) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** A two-digit year: below 70 is this century. */
function fullYear(year: string): number {
  if (year.length !== 2) return Number(year);
  return Number(year) + (Number(year) < 70 ? 2000 : 1900);
}

/** The first such weekday strictly after `today`. */
function nextWeekday(word: string, today: DayKey): DayKey | null {
  const target = WEEKDAY_NAMES.findIndex((name) => name === word || name.slice(0, 3) === word);
  if (target < 0) return null;
  return addDays(today, ((target - weekdayOf(today) + 6) % 7) + 1);
}

/** The written-out forms; undefined when the text has none of their shapes. */
function parseCalendarDay(s: string, thisYear: number): DayKey | null | undefined {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (iso) return dayKey(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const us = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?$/.exec(s);
  if (us) return dayKey(us[3] === undefined ? thisYear : fullYear(us[3]), Number(us[1]), Number(us[2]));
  const monthFirst = /^([a-z]+) (\d{1,2})(?:(?:, ?| )(\d{4}))?$/.exec(s);
  if (monthFirst) {
    const [, word = "", day, year] = monthFirst;
    return dayKey(Number(year ?? thisYear), monthOf(word), Number(day));
  }
  const dayFirst = /^(\d{1,2}) ([a-z]+)(?:(?:, ?| )(\d{4}|\d{2}))?$/.exec(s);
  if (dayFirst) {
    const [, day, word = "", year] = dayFirst;
    return dayKey(year === undefined ? thisYear : fullYear(year), monthOf(word), Number(day));
  }
  return undefined;
}

/**
 * A date as a person types it, case-insensitive: ISO, US `M/D[/YYYY|/YY]`, `Mon D[, YYYY]`, `D Mon [YYYY|YY]`,
 * "today", "tomorrow", "yesterday" or "next <weekday>". A missing year is `today`'s. Null when the text is none
 * of these or names a day that does not exist.
 */
export function parseTypedDate(text: string, today: DayKey): DayKey | null {
  const s = text.trim().toLowerCase().replace(/\s+/g, " ");
  const offset = OFFSETS.get(s);
  if (offset !== undefined) return addDays(today, offset);
  const numbered = parseCalendarDay(s, parseDayParts(today).year);
  if (numbered !== undefined) return numbered;
  const next = /^next ([a-z]+)$/.exec(s);
  return next ? nextWeekday(next[1] ?? "", today) : null;
}

/** A time of day on the 24-hour clock. */
export interface ClockTime {
  hour: number;
  minute: number;
}

/** "3:15 PM", "3pm" or the 24-hour "15:15"; null when the text is none of these. */
export function parseTypedTime(text: string): ClockTime | null {
  const m = /^(\d{1,2})(?::(\d{2}))? ?(?:([ap])\.?(?:m\.?)?)?$/.exec(text.trim().toLowerCase().replace(/\s+/g, " "));
  if (!m) return null;
  const [, h = "", min, half] = m;
  const hour = Number(h);
  const minute = Number(min ?? 0);
  if (minute > 59) return null;
  if (half === undefined) return min !== undefined && hour <= 23 ? { hour, minute } : null;
  if (hour < 1 || hour > 12) return null;
  return { hour: (hour % 12) + (half === "p" ? 12 : 0), minute };
}

/** "3:15 PM", the form `parseTypedTime` reads back. */
export function formatTypedTime({ hour, minute }: ClockTime): string {
  return `${((hour + 11) % 12) + 1}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

const clockCache = new Map<string, Intl.DateTimeFormat>();

/** The calendar day and time of day that clocks in `zone` show at `instant`. */
export function wallClock(instant: string, zone: string): ClockTime & { day: DayKey } {
  let fmt = clockCache.get(zone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    clockCache.set(zone, fmt);
  }
  const date = new Date(instant);
  const parts = fmt.formatToParts(date);
  const part = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return { day: dayKeyInZone(date, zone), hour: part("hour"), minute: part("minute") };
}

/** The UTC instant at which clocks in `zone` show `time` on `day`. A time skipped by DST moves forward. */
export function zonedInstant(day: DayKey, time: ClockTime, zone: string): string {
  const { year, month, day: date } = parseDayParts(day);
  const wanted = Date.UTC(year, month - 1, date, time.hour, time.minute);
  const offsetAt = (ms: number): number => {
    const wall = wallClock(new Date(ms).toISOString(), zone);
    const p = parseDayParts(wall.day);
    return Date.UTC(p.year, p.month - 1, p.day, wall.hour, wall.minute) - ms;
  };
  return new Date(wanted - offsetAt(wanted - offsetAt(wanted))).toISOString();
}
