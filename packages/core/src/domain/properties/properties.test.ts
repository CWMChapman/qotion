import { OptionId, PropertyId, type PropertyDefParsed, type UnknownPropertyDef, parsePropertyValue } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import {
  coerceValue,
  compareValues,
  formatValue,
  isEmptyValue,
  optionsOf,
  plainText,
  richTextFromPlain,
  statusGroupOf,
} from "./index.ts";

const pid = (n: number) => PropertyId.parse(`00000000-0000-4000-8000-${String(n).padStart(12, "0")}`);
const oid = (n: number) => OptionId.parse(`10000000-0000-4000-8000-${String(n).padStart(12, "0")}`);

const OPT_A = oid(1);
const OPT_B = oid(2);
const OPT_C = oid(3);

const TITLE_DEF: PropertyDefParsed = { v: 1, id: pid(1), name: "Title", type: "title", config: {} };
const TEXT_DEF: PropertyDefParsed = { v: 1, id: pid(2), name: "Notes", type: "text", config: {} };
const NUM_DEF: PropertyDefParsed = { v: 1, id: pid(3), name: "Count", type: "number", config: { format: "number" } };
const NUM_COMMAS_DEF: PropertyDefParsed = {
  v: 1,
  id: pid(4),
  name: "Invites",
  type: "number",
  config: { format: "number_with_commas" },
};
const NUM_PCT_DEF: PropertyDefParsed = {
  v: 1,
  id: pid(5),
  name: "Rate",
  type: "number",
  config: { format: "percent" },
};
const SELECT_DEF: PropertyDefParsed = {
  v: 1,
  id: pid(6),
  name: "Category",
  type: "select",
  config: {
    options: [
      { id: OPT_A, name: "Workshop", color: "red" },
      { id: OPT_B, name: "Talk", color: "blue" },
    ],
  },
};
const STATUS_DEF: PropertyDefParsed = {
  v: 1,
  id: pid(7),
  name: "Status",
  type: "status",
  config: {
    // Deliberately out of group order in `options` to verify `compareValues` sorts by group.
    options: [
      { id: OPT_C, name: "Done", color: "green" },
      { id: OPT_A, name: "Proposed", color: "purple" },
      { id: OPT_B, name: "Drafting", color: "blue" },
    ],
    groups: [
      { id: "to_do", name: "To-do", optionIds: [OPT_A] },
      { id: "in_progress", name: "In progress", optionIds: [OPT_B] },
      { id: "complete", name: "Complete", optionIds: [OPT_C] },
    ],
  },
};
const DATE_DEF: PropertyDefParsed = { v: 1, id: pid(8), name: "Date", type: "date", config: {} };
const URL_DEF: PropertyDefParsed = { v: 1, id: pid(9), name: "Link", type: "url", config: {} };
const CHECKBOX_DEF: PropertyDefParsed = { v: 1, id: pid(10), name: "OK", type: "checkbox", config: {} };
const FORMULA_DEF: PropertyDefParsed = {
  v: 1,
  id: pid(11),
  name: "Score",
  type: "formula",
  config: { formulaVersion: 1, expression: "1" },
};
const UNKNOWN_DEF: UnknownPropertyDef = {
  v: 1,
  id: pid(12),
  name: "Future",
  type: "unknown",
  rawType: "rollup",
  raw: {},
};

describe("properties: richText round-trip", () => {
  it.each(["", "hello", "line 1\nline 2", "🚀"])("plainText(richTextFromPlain(%j)) === %j", (s) => {
    const rt = richTextFromPlain(s);
    if (s === "") expect(rt).toEqual([]);
    expect(plainText(rt)).toBe(s);
  });
});

describe("properties: compareValues empties last per type", () => {
  const cases: Array<{ label: string; def: PropertyDefParsed; nonEmpty: unknown; empty: unknown }> = [
    { label: "title", def: TITLE_DEF, nonEmpty: [{ text: "Alpha" }], empty: [] },
    { label: "text", def: TEXT_DEF, nonEmpty: [{ text: "Note" }], empty: null },
    { label: "number", def: NUM_DEF, nonEmpty: 0, empty: null },
    { label: "select", def: SELECT_DEF, nonEmpty: OPT_A, empty: null },
    { label: "status", def: STATUS_DEF, nonEmpty: OPT_A, empty: null },
    { label: "date", def: DATE_DEF, nonEmpty: { start: "2026-12-09" }, empty: null },
    { label: "url", def: URL_DEF, nonEmpty: "https://example.com", empty: "" },
    { label: "checkbox", def: CHECKBOX_DEF, nonEmpty: false, empty: null },
    { label: "formula", def: FORMULA_DEF, nonEmpty: 42, empty: null },
  ];

  it.each(cases)("$label: non-empty < empty and empty > non-empty", ({ def, nonEmpty, empty }) => {
    expect(isEmptyValue(def, empty)).toBe(true);
    expect(isEmptyValue(def, nonEmpty)).toBe(false);
    expect(compareValues(def, nonEmpty, empty)).toBeLessThan(0);
    expect(compareValues(def, empty, nonEmpty)).toBeGreaterThan(0);
    expect(compareValues(def, empty, empty)).toBe(0);
  });

  it("orders status options by group (to_do < in_progress < complete)", () => {
    expect(statusGroupOf(STATUS_DEF, OPT_A)?.id).toBe("to_do");
    expect(statusGroupOf(STATUS_DEF, OPT_B)?.id).toBe("in_progress");
    expect(statusGroupOf(STATUS_DEF, OPT_C)?.id).toBe("complete");
    expect(compareValues(STATUS_DEF, OPT_A, OPT_B)).toBeLessThan(0);
    expect(compareValues(STATUS_DEF, OPT_B, OPT_C)).toBeLessThan(0);
    expect(compareValues(STATUS_DEF, OPT_C, OPT_A)).toBeGreaterThan(0);
  });
});

describe("properties: formatValue", () => {
  const ctx = { zone: "UTC" };
  const cases: Array<{ label: string; def: PropertyDefParsed; value: unknown; expected: string }> = [
    { label: "number", def: NUM_DEF, value: 42, expected: "42" },
    { label: "number_with_commas", def: NUM_COMMAS_DEF, value: 120000, expected: "120,000" },
    { label: "percent", def: NUM_PCT_DEF, value: 12.5, expected: "12.5%" },
    { label: "select option name", def: SELECT_DEF, value: OPT_B, expected: "Talk" },
    { label: "status option name", def: STATUS_DEF, value: OPT_C, expected: "Done" },
    { label: "checkbox true", def: CHECKBOX_DEF, value: true, expected: "✓" },
    { label: "checkbox false", def: CHECKBOX_DEF, value: false, expected: "" },
    { label: "date", def: DATE_DEF, value: { start: "2026-12-09" }, expected: "December 9, 2026" },
    { label: "unknown type", def: UNKNOWN_DEF, value: "anything", expected: "" },
  ];

  it.each(cases)("$label -> $expected", ({ def, value, expected }) => {
    expect(formatValue(def, value, ctx)).toBe(expected);
  });
});

describe("properties: non-canonical stored instants (no fraction) stay readable", () => {
  const stored = parsePropertyValue(DATE_DEF, { start: "2026-12-09T20:00:00Z" });

  it("formats, compares and coerces like the .000Z form", () => {
    expect(formatValue(DATE_DEF, stored, { zone: "UTC" })).toBe("December 9, 2026 8:00 PM");
    expect(compareValues(DATE_DEF, stored, { start: "2026-12-09T21:00:00.000Z" })).toBeLessThan(0);
    expect(compareValues(DATE_DEF, { start: "2026-12-09T20:00:00Z" }, { start: "2026-12-09T19:00:00.000Z" })).toBeGreaterThan(0);
    expect(coerceValue(DATE_DEF, TEXT_DEF, { start: "2026-12-09T20:00:00Z" })).toEqual(richTextFromPlain("2026-12-09T20:00:00.000Z"));
  });
});

describe("properties: coerceValue", () => {
  const textToTargetCases: Array<{
    label: string;
    to: PropertyDefParsed;
    input: string;
    expected: unknown;
  }> = [
    { label: "text -> number (valid)", to: NUM_DEF, input: " 42.5 ", expected: 42.5 },
    { label: "text -> number (invalid)", to: NUM_DEF, input: "abc", expected: null },
    { label: "text -> select (by name, case-insensitive)", to: SELECT_DEF, input: "talk", expected: OPT_B },
    { label: "text -> select (missing)", to: SELECT_DEF, input: "TikTok", expected: null },
    { label: "text -> url (valid)", to: URL_DEF, input: "https://example.com", expected: "https://example.com" },
    { label: "text -> url (unsafe)", to: URL_DEF, input: "javascript:alert(1)", expected: null },
    { label: "text -> checkbox (true)", to: CHECKBOX_DEF, input: "yes", expected: true },
    { label: "text -> checkbox (false)", to: CHECKBOX_DEF, input: "false", expected: false },
    { label: "text -> date (valid)", to: DATE_DEF, input: "2026-12-09", expected: { start: "2026-12-09" } },
    { label: "text -> date (invalid)", to: DATE_DEF, input: "not-a-date", expected: null },
  ];

  it.each(textToTargetCases)("$label", ({ to, input, expected }) => {
    expect(coerceValue(TEXT_DEF, to, richTextFromPlain(input))).toEqual(expected);
  });

  const anythingToTextCases: Array<{ label: string; from: PropertyDefParsed; value: unknown; expected: string }> = [
    { label: "number -> text", from: NUM_DEF, value: 99, expected: "99" },
    { label: "select -> text", from: SELECT_DEF, value: OPT_A, expected: "Workshop" },
    { label: "status -> text", from: STATUS_DEF, value: OPT_B, expected: "Drafting" },
    { label: "date -> text", from: DATE_DEF, value: { start: "2026-12-09" }, expected: "2026-12-09" },
    { label: "url -> text", from: URL_DEF, value: "https://x.dev", expected: "https://x.dev" },
    { label: "checkbox -> text", from: CHECKBOX_DEF, value: true, expected: "true" },
  ];

  it.each(anythingToTextCases)("$label", ({ from, value, expected }) => {
    expect(coerceValue(from, TEXT_DEF, value)).toEqual(richTextFromPlain(expected));
  });
});

describe("properties: optionsOf status group order", () => {
  it("returns status options in group order regardless of config.options order", () => {
    expect(optionsOf(STATUS_DEF).map((o) => o.name)).toEqual(["Proposed", "Drafting", "Done"]);
  });

  it("appends ungrouped status options at the end", () => {
    const optD = oid(4);
    const withUngrouped: PropertyDefParsed = {
      ...STATUS_DEF,
      type: "status",
      config: {
        options: [...STATUS_DEF.config.options, { id: optD, name: "Archived", color: "gray" }],
        groups: STATUS_DEF.config.groups,
      },
    };
    expect(optionsOf(withUngrouped).map((o) => o.name)).toEqual(["Proposed", "Drafting", "Done", "Archived"]);
  });
});
