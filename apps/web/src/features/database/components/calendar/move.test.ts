import { describe, expect, it } from "vitest";
import { shiftToDay } from "./move.ts";

describe("shiftToDay", () => {
  it.each([
    [{ start: "2026-12-03T18:00:00Z", end: "2026-12-04T18:00:00Z" }, { start: "2026-12-05T18:00:00Z", end: "2026-12-06T18:00:00Z" }],
    [{ start: "2026-12-03T23:30:00.000Z", zone: "Asia/Tokyo" }, { start: "2026-12-05T23:30:00.000Z", zone: "Asia/Tokyo" }],
    [{ start: "2026-12-03", end: "2026-12-31" }, { start: "2026-12-05", end: "2027-01-02" }],
  ])("moves %o two days later", (from, to) => {
    expect(shiftToDay(from, "2026-12-03", "2026-12-05")).toEqual(to);
  });
});
