import { describe, expect, it } from "vitest";
import { relativeTime } from "./relativeTime.ts";

describe("relativeTime", () => {
  const now = Date.parse("2026-12-09T12:00:00.000Z");

  it.each([
    ["2026-12-09T11:59:30.000Z", "just now"],
    ["2026-12-09T11:55:00.000Z", "5m ago"],
    ["2026-12-09T09:00:00.000Z", "3h ago"],
    ["2026-12-07T12:00:00.000Z", "2d ago"],
    ["2026-10-05T12:00:00.000Z", "Oct 5"],
    ["2025-10-05T12:00:00.000Z", "Oct 5, 2025"],
    ["not a date", "not a date"],
  ])("formats %s as %s", (iso, label) => {
    expect(relativeTime(iso, now)).toBe(label);
  });
});
