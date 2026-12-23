import { describe, expect, it } from "vitest";
import { type PropertyDef, PropertyDef as PropertyDefSchema, parsePropertyDef, validatePropertyValue } from "../index.ts";

const id = (n: number) => `01950000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const OPT_A = id(70);
const OPT_B = id(71);
const OPT_C = id(72);

function def(type: string, config: unknown): PropertyDef {
  return PropertyDefSchema.parse({ v: 1, id: id(1), name: type, type, config });
}

const SELECT = def("select", { options: [{ id: OPT_A, name: "A", color: "gray" }, { id: OPT_B, name: "B", color: "blue" }] });
const STATUS = def("status", {
  options: [{ id: OPT_A, name: "A", color: "gray" }, { id: OPT_B, name: "B", color: "blue" }, { id: OPT_C, name: "C", color: "green" }],
  groups: [
    { id: "to_do", name: "To-do", optionIds: [OPT_A] },
    { id: "in_progress", name: "In progress", optionIds: [OPT_B] },
    { id: "complete", name: "Complete", optionIds: [OPT_C] },
  ],
});
const FORMULA = def("formula", { formulaVersion: 1, expression: "1" });

const TYPES: Array<[string, PropertyDef, unknown[], unknown[]]> = [
  ["title", def("title", {}), [[{ text: "Hi", bold: true }], []], ["Hi", [{ nope: 1 }], [{ text: "x", href: "javascript:alert(1)" }], 3]],
  ["text", def("text", {}), [[{ text: "Hi" }]], ["Hi", { text: "x" }, true]],
  ["number", def("number", { format: "number" }), [0, -3.5, 1e9], ["1", Number.NaN, Number.POSITIVE_INFINITY, [1]]],
  ["select", SELECT, [OPT_A, OPT_B], [id(99), "A", 5, [OPT_A]]],
  ["status", STATUS, [OPT_A, OPT_C], [id(99), "done", false]],
  ["date", def("date", {}), [{ start: "2026-12-09" }, { start: "2026-12-09T11:00:00.000Z", end: "2026-12-10T11:00:00.000Z" }], ["2026-12-09", { start: "nope" }, { start: "2026-12-09", end: "2026-12-01" }]],
  ["url", def("url", {}), ["https://example.com/a", "mailto:a@b.co"], ["javascript:alert(1)", "example.com", 5, ""]],
  ["checkbox", def("checkbox", {}), [true, false], ["true", 1, 0]],
];

describe("validatePropertyValue", () => {
  describe.each(TYPES.map(([type, ...rest]) => ({ type, rest })))("$type", ({ rest }) => {
    const [property, valid, invalid] = rest;
    it.each(valid.map((v) => [JSON.stringify(v), v] as const))("accepts %s", (_label, raw) => {
      const result = validatePropertyValue(property, raw);
      expect(result).toEqual({ ok: true, value: raw });
    });

    it.each(invalid.map((v) => [String(JSON.stringify(v)), v] as const))("rejects %s without coercing it to null", (_label, raw) => {
      const result = validatePropertyValue(property, raw);
      expect(result.ok).toBe(false);
      expect("value" in result).toBe(false);
      if (!result.ok) expect(result.reason).toBe("INVALID_VALUE");
    });

    it("null is valid and clears the value", () => {
      expect(validatePropertyValue(property, null)).toEqual({ ok: true, value: null });
    });
  });

  it("rejects an option id that is not in the property's config", () => {
    expect(validatePropertyValue(SELECT, OPT_C)).toMatchObject({ ok: false, reason: "INVALID_VALUE" });
    expect(validatePropertyValue(STATUS, id(99))).toMatchObject({ ok: false, reason: "INVALID_VALUE" });
  });

  it("formula values are never writable", () => {
    expect(validatePropertyValue(FORMULA, 1)).toMatchObject({ ok: false, reason: "FORMULA_NOT_WRITABLE" });
    expect(validatePropertyValue(FORMULA, "x")).toMatchObject({ ok: false, reason: "FORMULA_NOT_WRITABLE" });
  });

  it("a property of an unreadable (unknown) type is never writable", () => {
    const unknown = parsePropertyDef({ v: 1, id: id(5), name: "Future", type: "relation", config: {} });
    expect(unknown.type).toBe("unknown");
    expect(validatePropertyValue(unknown, "x")).toMatchObject({ ok: false, reason: "FORMULA_NOT_WRITABLE" });
  });
});
