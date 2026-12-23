import { describe, expect, it } from "vitest";
import { formatTypedTime, parseTypedDate, parseTypedTime, wallClock, zonedInstant } from "./parse.ts";

const TODAY = "2026-12-10"; // a Thursday

describe("parseTypedDate", () => {
  it.each([
    ["dec 5", "2026-12-05"],
    ["3/5", "2026-03-05"],
    ["3/5/2027", "2027-03-05"],
    ["2026-03-05", "2026-03-05"],
    ["December 25, 2026", "2026-12-25"],
    ["Sept 1 2027", "2027-09-01"],
    ["5 Jan", "2026-01-05"],
    ["Feb 29 2028", "2028-02-29"],
    ["Today", "2026-12-10"],
    ["tomorrow", "2026-12-11"],
    ["yesterday", "2026-12-09"],
    ["next friday", "2026-12-11"],
    ["next thu", "2026-12-17"],
    ["1/2/26", "2026-01-02"],
    ["1/2/99", "1999-01-02"],
    ["2 Jan 26", "2026-01-02"],
  ])("reads %s", (text, day) => {
    expect(parseTypedDate(text, TODAY)).toBe(day);
  });

  it.each(["2027-02-30", "Feb 29 2027", "31/02/2027", "5", "1/1/0001", "next week", "", "de 5", "constructor"])("rejects %j", (text) => {
    expect(parseTypedDate(text, TODAY)).toBeNull();
  });
});

describe("times", () => {
  it.each([
    ["3:15 PM", 15, 15],
    ["12 am", 0, 0],
    ["12:30pm", 12, 30],
    ["09:05", 9, 5],
  ])("reads %s", (text, hour, minute) => {
    expect(parseTypedTime(text)).toEqual({ hour, minute });
  });

  it.each(["13 pm", "3", "3:75 PM", "24:00", "noon"])("rejects %j", (text) => {
    expect(parseTypedTime(text)).toBeNull();
  });

  it("formats what it reads back", () => {
    expect(formatTypedTime({ hour: 0, minute: 5 })).toBe("12:05 AM");
  });

  it("converts a wall-clock time in a zone to the instant and back, across a DST change", () => {
    expect(zonedInstant("2026-12-01", { hour: 12, minute: 30 }, "Asia/Kolkata")).toBe("2026-12-01T07:00:00.000Z");
    expect(zonedInstant("2026-03-09", { hour: 9, minute: 0 }, "America/New_York")).toBe("2026-03-09T13:00:00.000Z");
    expect(wallClock("2026-03-07T14:00:00.000Z", "America/New_York")).toEqual({ day: "2026-03-07", hour: 9, minute: 0 });
  });
});
