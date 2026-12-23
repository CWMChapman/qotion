import { type NotionValue, OptionId, PropertyDef, PropertyId, UserId } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { mapTargetValue, mapValue } from "./values.ts";

const ID = PropertyId.parse("112bd22a-7832-8573-a203-23d59e4e88c6");
const OPT_RED = OptionId.parse("618795e6-2ba4-8d8c-a6d0-ff40ab432cf6");

function configOf(type: PropertyDef["type"]): unknown {
  const red = { id: OPT_RED, name: "Red", color: "red" };
  switch (type) {
    case "select":
      return { options: [red] };
    case "status":
      return {
        options: [red],
        groups: [
          { id: "to_do", name: "To do", optionIds: [OPT_RED] },
          { id: "in_progress", name: "In progress", optionIds: [] },
          { id: "complete", name: "Complete", optionIds: [] },
        ],
      };
    case "number":
      return { format: "number" };
    case "formula":
      return { formulaVersion: 1, expression: "1" };
    default:
      return {};
  }
}

function def(type: PropertyDef["type"], name = "Col"): PropertyDef {
  return PropertyDef.parse({ v: 1, id: ID, name, type, config: configOf(type) });
}

const NO_OPTIONS = new Map<string, OptionId>();
const RED_ONLY = new Map<string, OptionId>([["Red", OPT_RED]]);

describe("mapValue: each Notion value shape", () => {
  it.each<{ label: string; type: PropertyDef["type"]; raw: NotionValue; expected: unknown }>([
    { label: "rich text", type: "text", raw: { type: "rich_text", spans: [{ text: "Launch video", bold: true }] }, expected: [{ text: "Launch video", bold: true }] },
    { label: "select option", type: "select", raw: { type: "option", name: "Red" }, expected: OPT_RED },
    { label: "status option", type: "status", raw: { type: "option", name: "Red" }, expected: OPT_RED },
    { label: "number", type: "number", raw: { type: "number", value: 42 }, expected: 42 },
    { label: "checkbox", type: "checkbox", raw: { type: "checkbox", value: false }, expected: false },
    { label: "url", type: "url", raw: { type: "url", value: "https://example.com/a" }, expected: "https://example.com/a" },
  ])("$label maps", ({ type, raw, expected }) => {
    const result = mapValue(def(type), raw, RED_ONLY);
    expect(result).toEqual({ value: expected, warning: undefined });
  });

  it.each<{ label: string; type: PropertyDef["type"]; raw: NotionValue }>([
    { label: "empty value", type: "text", raw: { type: "empty" } },
    { label: "null option", type: "select", raw: { type: "option", name: null } },
    { label: "null number", type: "number", raw: { type: "number", value: null } },
    { label: "null url", type: "url", raw: { type: "url", value: null } },
  ])("$label is absent", ({ type, raw }) => {
    expect(mapValue(def(type), raw, RED_ONLY)).toEqual({ value: undefined, warning: undefined });
  });

  it("an option name missing from the property is dropped with a warning", () => {
    const result = mapValue(def("select"), { type: "option", name: "Blue" }, RED_ONLY);
    expect(result.value).toBeUndefined();
    expect(result.warning).toContain("Blue");
  });

  it("a value that does not fit the property type is dropped with a warning", () => {
    const result = mapValue(def("number"), { type: "checkbox", value: true }, NO_OPTIONS);
    expect(result.value).toBeUndefined();
    expect(result.warning).toContain("does not fit");
  });

  it("rich text over 2,000 spans is truncated with a warning", () => {
    const spans = Array.from({ length: 2_001 }, (_, i) => ({ text: `s${i}` }));
    const result = mapValue(def("text"), { type: "rich_text", spans }, NO_OPTIONS);
    expect(Array.isArray(result.value) ? result.value.length : -1).toBe(2_000);
    expect(result.warning).toContain("truncated");
  });
});

describe("mapValue: dates", () => {
  it("a datetime becomes a UTC instant with its IANA zone", () => {
    const result = mapValue(
      def("date"),
      { type: "date", start: "2026-10-22T09:30:00.000+05:30", isDatetime: true, timeZone: "Asia/Kolkata" },
      NO_OPTIONS,
    );
    expect(result).toEqual({ value: { start: "2026-10-22T04:00:00.000Z", zone: "Asia/Kolkata" }, warning: undefined });
  });

  it("a datetime without a timeZone is stored without a zone, so it shows in the viewer's", () => {
    const raw = { type: "date" as const, start: "2026-10-22T09:30:00.000Z", isDatetime: true, timeZone: null };
    const { value } = mapValue(def("date"), raw, NO_OPTIONS);
    expect(value).toEqual({ start: "2026-10-22T09:30:00.000Z" });
    expect(value).not.toHaveProperty("zone");
  });

  it("a date-only value stays YYYY-MM-DD with no zone", () => {
    const result = mapValue(
      def("date"),
      { type: "date", start: "2026-10-22", isDatetime: false, timeZone: "Asia/Kolkata" },
      NO_OPTIONS,
    );
    expect(result).toEqual({ value: { start: "2026-10-22" }, warning: undefined });
  });

  it("an end of null is dropped and a range keeps its end", () => {
    const open = mapValue(def("date"), { type: "date", start: "2026-10-22", end: null, isDatetime: false }, NO_OPTIONS);
    expect(open.value).toEqual({ start: "2026-10-22" });
    const range = mapValue(def("date"), { type: "date", start: "2026-10-22", end: "2026-10-24", isDatetime: false }, NO_OPTIONS);
    expect(range.value).toEqual({ start: "2026-10-22", end: "2026-10-24" });
  });

  it("a datetime with no offset is dropped with a warning instead of reading local time", () => {
    const result = mapValue(def("date"), { type: "date", start: "2026-10-22T09:30:00.000", isDatetime: true }, NO_OPTIONS);
    expect(result.value).toBeUndefined();
    expect(result.warning).toBeDefined();
  });
});

describe("mapValue: urls", () => {
  it.each(["http://a.example", "https://a.example/x?y=1", "mailto:someone@example.com"])("%s is kept", (value) => {
    expect(mapValue(def("url"), { type: "url", value }, NO_OPTIONS).value).toBe(value);
  });

  it("a javascript: url is dropped with a warning", () => {
    const result = mapValue(def("url"), { type: "url", value: "javascript:alert(1)" }, NO_OPTIONS);
    expect(result.value).toBeUndefined();
    expect(result.warning).toContain("dropped");
    expect(result.warning).not.toContain("javascript");
  });
});

describe("files values", () => {
  const def = PropertyDef.parse({ v: 1, id: "01950000-0000-7000-8000-0000000000f1", name: "Docs", type: "files", config: {} });

  it("writes links with the row and leaves a list with a Notion-hosted file to the download step", () => {
    const external = { url: "https://example.com/a.pdf", name: "a.pdf" };
    expect(mapValue(def, { type: "files", files: [external] }, new Map()).value).toEqual([{ kind: "link", ...external }]);
    const hosted = { url: "https://prod-files-secure.s3.us-west-2.amazonaws.com/a/b.png", name: "b.png" };
    expect(mapValue(def, { type: "files", files: [external, hosted] }, new Map())).toEqual({ value: undefined, warning: undefined });
  });
});

describe("mapValue: multi-select and plain values", () => {
  it.each<{ label: string; names: string[]; value: unknown; warns: boolean }>([
    { label: "known names, once each", names: ["Red", "Red"], value: [OPT_RED], warns: false },
    { label: "partly known names keep the known ones", names: ["Red", "Nope"], value: [OPT_RED], warns: true },
    { label: "only unknown names", names: ["Nope"], value: undefined, warns: true },
    { label: "no names", names: [], value: undefined, warns: false },
  ])("$label", ({ names, value, warns }) => {
    const out = mapValue(PropertyDef.parse({ v: 1, id: ID, name: "Tags", type: "multi_select", config: { options: [] } }), { type: "options", names }, RED_ONLY);
    expect(out.value).toEqual(value);
    expect(out.warning !== undefined).toBe(warns);
  });

  it.each<{ type: "email" | "phone"; raw: string | null; value: unknown }>([
    { type: "email", raw: "a@b.test", value: "a@b.test" },
    { type: "phone", raw: "", value: undefined },
    { type: "phone", raw: null, value: undefined },
    { type: "email", raw: "x".repeat(400), value: "x".repeat(320) },
  ])("$type $raw", ({ type, raw, value }) => {
    expect(mapValue(def(type), { type: "plain", value: raw }, NO_OPTIONS).value).toEqual(value);
  });
});

describe("mapValue: people", () => {
  const def = PropertyDef.parse({ v: 1, id: ID, name: "Who", type: "person", config: {} });
  const members = [
    { id: UserId.parse("01950000-0000-7000-8000-000000000001"), name: "Ada", email: "ada@example.com" },
    { id: UserId.parse("01950000-0000-7000-8000-000000000002"), name: "Bob", email: "bob@example.com" },
  ];
  const run = (people: Array<{ name?: string; email?: string }>) =>
    mapTargetValue({ def, optionIdsByName: NO_OPTIONS, members }, { type: "people", people: people.map((p, i) => ({ notionId: String(i), ...p })) });

  it("matches by email first, then by name, and reports the rest", () => {
    expect(run([{ name: "Bob", email: "ADA@example.com" }, { name: "bob" }])).toEqual({ value: [members[0]?.id, members[1]?.id], warning: undefined });
    expect(run([{ name: "Ada" }, { name: "Zed" }])).toEqual({ value: [members[0]?.id], warning: '1 people in "Who" are not members of this workspace and were left out' });
    expect(run([{ name: "Zed" }]).value).toBeUndefined();
    expect(run([])).toEqual({ value: undefined, warning: undefined });
  });
});
