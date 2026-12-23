import type { RelativeDay, RelativeRange } from "@tn/core/contracts";
import { addDays, addMonths, dayKeyInZone, weekdayOf, type DayContext, type DayKey, type QueryContext } from "./days.ts";

function assertNever(x: never): never {
  throw new Error(`Unexpected value: ${String(x)}`);
}

/** Resolve a relative day token against `ctx.now` in `ctx.zone`. */
export function resolveRelative(token: RelativeDay, ctx: DayContext): DayKey {
  const today = dayKeyInZone(ctx.now, ctx.zone);
  switch (token) {
    case "today":
      return today;
    case "tomorrow":
      return addDays(today, 1);
    case "yesterday":
      return addDays(today, -1);
    case "one_week_ago":
      return addDays(today, -7);
    case "one_week_from_now":
      return addDays(today, 7);
    case "one_month_ago":
      return addMonths(today, -1);
    case "one_month_from_now":
      return addMonths(today, 1);
    default:
      return assertNever(token);
  }
}

/** Resolve an inclusive `[start, end]` day-key range for a relative range token. */
export function relativeRange(range: RelativeRange, ctx: QueryContext): { start: DayKey; end: DayKey } {
  const today = dayKeyInZone(ctx.now, ctx.zone);
  switch (range) {
    case "this_week": {
      const offset = (weekdayOf(today) - ctx.weekStart + 7) % 7;
      const start = addDays(today, -offset);
      return { start, end: addDays(start, 6) };
    }
    case "past_week":
      return { start: addDays(today, -7), end: today };
    case "next_week":
      return { start: today, end: addDays(today, 7) };
    case "this_month": {
      const start = `${today.slice(0, 7)}-01`;
      return { start, end: addDays(addMonths(start, 1), -1) };
    }
    case "past_month":
      return { start: addMonths(today, -1), end: today };
    case "next_month":
      return { start: today, end: addMonths(today, 1) };
    default:
      return assertNever(range);
  }
}
