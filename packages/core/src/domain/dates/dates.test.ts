import { describe, expect, it, vi } from "vitest";
import {
  addDays,
  addMonths,
  dateValueDay,
  dayKeyInZone,
  formatDate,
  formatDateShort,
  monthName,
  relativeRange,
  resolveRelative,
  weekdayOf,
} from "./index.ts";

describe("dayKeyInZone", () => {
  it.each([
    { instant: new Date("2026-12-09T20:00:00Z"), zone: "Asia/Kolkata", expected: "2026-12-10" },
    { instant: new Date("2026-12-09T20:00:00Z"), zone: "America/New_York", expected: "2026-12-09" },
  ])("formats $instant in $zone as $expected", ({ instant, zone, expected }) => {
    expect(dayKeyInZone(instant, zone)).toBe(expected);
  });
});

describe("addMonths and addDays", () => {
  it.each([
    { key: "2026-01-31", months: 1, expected: "2026-02-28" },
    { key: "2028-01-31", months: 1, expected: "2028-02-29" },
    { key: "2026-03-31", months: -1, expected: "2026-02-28" },
    { key: "2026-12-15", months: 1, expected: "2027-01-15" },
  ])("addMonths($key, $months) = $expected", ({ key, months, expected }) => {
    expect(addMonths(key, months)).toBe(expected);
  });

  it.each([
    { key: "2026-12-28", days: 7, expected: "2027-01-04" },
    { key: "2026-03-01", days: -1, expected: "2026-02-28" },
    { key: "2028-03-01", days: -1, expected: "2028-02-29" },
  ])("addDays($key, $days) = $expected", ({ key, days, expected }) => {
    expect(addDays(key, days)).toBe(expected);
  });
});

describe("resolveRelative", () => {
  const ctx = { now: new Date("2026-12-09T10:00:00Z"), zone: "Asia/Kolkata" };

  it.each([
    { token: "today" as const, expected: "2026-12-09" },
    { token: "tomorrow" as const, expected: "2026-12-10" },
    { token: "yesterday" as const, expected: "2026-12-08" },
    { token: "one_week_from_now" as const, expected: "2026-12-16" },
    { token: "one_week_ago" as const, expected: "2026-12-02" },
    { token: "one_month_from_now" as const, expected: "2027-01-09" },
    { token: "one_month_ago" as const, expected: "2026-11-09" },
  ])("resolveRelative($token) = $expected", ({ token, expected }) => {
    expect(resolveRelative(token, ctx)).toBe(expected);
  });

  it.each([
    { token: "today" as const, zone: "Asia/Kolkata", now: new Date("2026-12-12T20:00:00Z"), expected: "2026-12-13" },
    { token: "today" as const, zone: "America/New_York", now: new Date("2026-12-12T20:00:00Z"), expected: "2026-12-12" },
  ])("resolveRelative($token) at $now in $zone = $expected", ({ token, zone, now, expected }) => {
    expect(resolveRelative(token, { now, zone })).toBe(expected);
  });
});

describe("relativeRange", () => {
  // 2026-12-06 is Sunday, 2026-12-12 is Saturday
  it.each([
    {
      name: "this_week on Sunday, weekStart=0",
      range: "this_week" as const,
      now: new Date("2026-12-06T10:00:00Z"),
      weekStart: 0 as const,
      expected: { start: "2026-12-06", end: "2026-12-12" },
    },
    {
      name: "this_week on Sunday, weekStart=1",
      range: "this_week" as const,
      now: new Date("2026-12-06T10:00:00Z"),
      weekStart: 1 as const,
      expected: { start: "2026-11-30", end: "2026-12-06" },
    },
    {
      name: "this_week on Saturday, weekStart=0",
      range: "this_week" as const,
      now: new Date("2026-12-12T10:00:00Z"),
      weekStart: 0 as const,
      expected: { start: "2026-12-06", end: "2026-12-12" },
    },
    {
      name: "this_week on Saturday, weekStart=1",
      range: "this_week" as const,
      now: new Date("2026-12-12T10:00:00Z"),
      weekStart: 1 as const,
      expected: { start: "2026-12-07", end: "2026-12-13" },
    },
    {
      name: "past_week",
      range: "past_week" as const,
      now: new Date("2026-12-09T10:00:00Z"),
      weekStart: 0 as const,
      expected: { start: "2026-12-02", end: "2026-12-09" },
    },
    {
      name: "next_week",
      range: "next_week" as const,
      now: new Date("2026-12-09T10:00:00Z"),
      weekStart: 0 as const,
      expected: { start: "2026-12-09", end: "2026-12-16" },
    },
    {
      name: "this_month (Feb leap year)",
      range: "this_month" as const,
      now: new Date("2028-02-15T10:00:00Z"),
      weekStart: 0 as const,
      expected: { start: "2028-02-01", end: "2028-02-29" },
    },
    {
      name: "past_month",
      range: "past_month" as const,
      now: new Date("2026-03-31T10:00:00Z"),
      weekStart: 0 as const,
      expected: { start: "2026-02-28", end: "2026-03-31" },
    },
    {
      name: "next_month",
      range: "next_month" as const,
      now: new Date("2026-01-31T10:00:00Z"),
      weekStart: 0 as const,
      expected: { start: "2026-01-31", end: "2026-02-28" },
    },
  ])("$name", ({ range, now, weekStart, expected }) => {
    expect(relativeRange(range, { now, zone: "Asia/Kolkata", weekStart })).toEqual(expected);
  });

  it.each([
    {
      name: "this_week across UTC boundary in Kolkata",
      range: "this_week" as const,
      now: new Date("2026-12-12T20:00:00Z"),
      zone: "Asia/Kolkata",
      weekStart: 0 as const,
      expected: { start: "2026-12-13", end: "2026-12-19" },
    },
    {
      name: "this_week across UTC boundary in New York",
      range: "this_week" as const,
      now: new Date("2026-12-12T20:00:00Z"),
      zone: "America/New_York",
      weekStart: 0 as const,
      expected: { start: "2026-12-06", end: "2026-12-12" },
    },
    {
      name: "this_month across month boundary in Kolkata",
      range: "this_month" as const,
      now: new Date("2026-11-30T20:00:00Z"),
      zone: "Asia/Kolkata",
      weekStart: 0 as const,
      expected: { start: "2026-12-01", end: "2026-12-31" },
    },
    {
      name: "this_month across month boundary in New York",
      range: "this_month" as const,
      now: new Date("2026-11-30T20:00:00Z"),
      zone: "America/New_York",
      weekStart: 0 as const,
      expected: { start: "2026-11-01", end: "2026-11-30" },
    },
  ])("$name", ({ range, now, zone, weekStart, expected }) => {
    expect(relativeRange(range, { now, zone, weekStart })).toEqual(expected);
  });
});

describe("dateValueDay, weekdayOf, monthName, formatDate, formatDateShort", () => {
  it.each([
    { value: { start: "2026-12-09" }, zone: "Asia/Kolkata", expected: "2026-12-09" },
    { value: { start: "2026-12-09T20:00:00Z" }, zone: "Asia/Kolkata", expected: "2026-12-10" },
    {
      value: { start: "2026-12-09T20:00:00Z", zone: "America/New_York" },
      zone: "Asia/Kolkata",
      expected: "2026-12-09",
    },
  ])("dateValueDay($value.start, $zone) = $expected", ({ value, zone, expected }) => {
    expect(dateValueDay(value, zone)).toBe(expected);
  });

  it.each([
    { value: null, zone: "Asia/Kolkata", expected: "" },
    { value: { start: "2026-12-09" }, zone: "Asia/Kolkata", expected: "December 9, 2026" },
    { value: { start: "2026-12-09T10:00:00Z" }, zone: "Asia/Kolkata", expected: "December 9, 2026 3:30 PM" },
    {
      value: { start: "2026-12-09T20:00:00Z", zone: "America/New_York" },
      zone: "Asia/Kolkata",
      expected: "December 9, 2026 3:00 PM",
    },
    {
      value: { start: "2026-12-09", end: "2026-12-11" },
      zone: "UTC",
      expected: "December 9, 2026 → December 11, 2026",
    },
  ])("formatDate($value, $zone) = $expected", ({ value, zone, expected }) => {
    expect(formatDate(value, { zone })).toBe(expected);
  });

  it.each([
    { value: null, zone: "UTC", expected: "" },
    { value: { start: "2026-12-09" }, zone: "UTC", expected: "Dec 9" },
    {
      value: { start: "2026-12-09T20:00:00Z" },
      zone: "Asia/Kolkata",
      expected: "Dec 10",
    },
    {
      value: { start: "2026-12-09T20:00:00Z", zone: "America/New_York" },
      zone: "Asia/Kolkata",
      expected: "Dec 9",
    },
  ])("formatDateShort($value, $zone) = $expected", ({ value, zone, expected }) => {
    expect(formatDateShort(value, { zone })).toBe(expected);
  });

  it("weekdayOf and monthName", () => {
    expect(weekdayOf("2026-12-06")).toBe(0);
    expect(weekdayOf("2026-12-12")).toBe(6);
    expect(monthName(0)).toBe("January");
    expect(monthName(11)).toBe("December");
  });

  it("reuses cached Intl.DateTimeFormat across 10,000 dateValueDay calls", () => {
    const spy = vi.spyOn(Intl, "DateTimeFormat");
    try {
      for (let i = 0; i < 10_000; i += 1) {
        expect(dateValueDay({ start: "2026-12-09T20:00:00Z" }, "Pacific/Auckland")).toBe("2026-12-10");
      }
      expect(spy.mock.calls.length).toBeLessThanOrEqual(1);
    } finally {
      spy.mockRestore();
    }
  });

  it("falls back to caller zone when stored DateValue.zone is invalid", () => {
    const invalidZoneValue = { start: "2026-12-09T20:00:00Z", zone: "Not/AZone" };
    expect(dateValueDay(invalidZoneValue, "Asia/Kolkata")).toBe("2026-12-10");
    expect(formatDate(invalidZoneValue, { zone: "Asia/Kolkata" })).toBe("December 10, 2026 1:30 AM");
    expect(formatDateShort(invalidZoneValue, { zone: "Asia/Kolkata" })).toBe("Dec 10");
  });
});
