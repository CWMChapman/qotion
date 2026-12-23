import type { DateValue } from "@tn/core/contracts";
import { dayKeyInZone, parseDayParts, resolveZone } from "./days.ts";

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const timeFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getTimeFormatter(zone: string): Intl.DateTimeFormat {
  let fmt = timeFormatterCache.get(zone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });
    timeFormatterCache.set(zone, fmt);
  }
  return fmt;
}

/** Return the English month name for a 0-based month index (0 = January .. 11 = December). */
export function monthName(m: number): string {
  return MONTHS[m] ?? "";
}

function formatSingleDate(raw: string, zone: string): string {
  const isInstant = raw.includes("T");
  const dayKey = isInstant ? dayKeyInZone(new Date(raw), zone) : raw;
  const { year, month, day } = parseDayParts(dayKey);
  const datePart = `${monthName(month - 1)} ${day}, ${year}`;
  if (!isInstant) {
    return datePart;
  }
  const timePart = getTimeFormatter(zone).format(new Date(raw));
  return `${datePart} ${timePart}`;
}

/** Format a `DateValue` as "December 9, 2026" (plus " 3:30 PM" for instants). */
export function formatDate(v: DateValue | null, opts: { zone: string }): string {
  if (!v || !v.start) {
    return "";
  }
  const zone = resolveZone(v.zone, opts.zone);
  const startText = formatSingleDate(v.start, zone);
  if (!v.end) {
    return startText;
  }
  return `${startText} → ${formatSingleDate(v.end, zone)}`;
}

/** Format a `DateValue` in short form ("Dec 9"). */
export function formatDateShort(v: DateValue | null, opts: { zone: string }): string {
  if (!v || !v.start) {
    return "";
  }
  const zone = resolveZone(v.zone, opts.zone);
  const dayKey = v.start.includes("T") ? dayKeyInZone(new Date(v.start), zone) : v.start;
  const { month, day } = parseDayParts(dayKey);
  return `${monthName(month - 1).slice(0, 3)} ${day}`;
}
