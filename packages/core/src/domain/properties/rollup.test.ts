import { PropertyDef, PropertyId, RollupFunction, type RollupValue, RowId, parsePropertyDef } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { matchesFilter } from "../query/filter.ts";
import { sortRowsWith } from "../query/sort.ts";
import { type QueryRow, getValue, schemaOf } from "../query/types.ts";
import { isEmptyValue } from "./compare.ts";
import { formatValue } from "./format.ts";
import { computeRollup, rollupFunctionsFor } from "./rollup.ts";

const pid = (n: number) => PropertyId.parse(`01950000-0000-7000-8000-${String(n).padStart(12, "0")}`);
const prop = (type: string, config: object = {}) => PropertyDef.parse({ v: 1, id: pid(1), name: "T", type, config });
const number = prop("number", { format: "number" });
const percent = prop("number", { format: "percent" });
const rollup = (fn: RollupFunction) => PropertyDef.parse({ v: 1, id: pid(2), name: "R", type: "rollup", config: { rollupVersion: 1, relationPropertyId: pid(3), targetPropertyId: pid(1), function: fn } });
const people = new Map([["01950000-0000-7000-8000-00000000000a" as never, "Ann"]]);

const [red, blue] = ["01950000-0000-7000-8000-0000000000a1", "01950000-0000-7000-8000-0000000000a2"];
const run = (...[fn, def, values, zone]: [RollupFunction, PropertyDef, unknown[], string?]) => computeRollup(fn, def, { values, ctx: { people, ...(zone === undefined ? {} : { zone }) } });
const num = (value: number | null) => ({ kind: "number", value });

describe("computeRollup", () => {
  it.each([
    ["count_all", [], 0], ["count_all", [1, null, 3], 3],
    ["count_values", [1, null, 3], 2], ["count_unique", [1, 1, 3], 2],
    ["count_empty", [1, null, null], 2], ["count_not_empty", [1, null], 1],
    ["sum", [], 0], ["sum", [1, null, 4, "9"], 5], ["average", [], null], ["average", [1, null, 3], 2],
    ["median", [5, 1, 3], 3], ["median", [4, 1, 3, 2], 2.5], ["min", [3, 1], 1], ["max", [3, 1], 3], ["range", [3, 1, 9], 8], ["range", [], null],
  ] as const)("%s of %j is %s", (fn, values, expected) => {
    expect(run(fn, number, [...values])).toMatchObject(num(expected));
  });

  it("gives percentages as fractions, null without rows, and scales a percent-formatted target", () => {
    expect(run("percent_empty", number, [])).toEqual({ kind: "number", value: null, format: "percent" });
    expect(run("percent_not_empty", number, [1, null])).toEqual({ kind: "number", value: 0.5, format: "percent" });
    expect(run("sum", percent, [20, 30])).toEqual({ kind: "number", value: 0.5, format: "percent" });
    const box = prop("checkbox");
    expect(run("checked", box, [true, false, null])).toEqual(num(1));
    expect(run("unchecked", box, [true, false, null])).toEqual(num(2));
    expect(run("percent_checked", box, [true, null])).toMatchObject({ value: 0.5 });
  });

  it("lists values by name, each item of a list value on its own", () => {
    const select = prop("multi_select", { options: [{ id: red, name: "Red", color: "red" }, { id: blue, name: "Blue", color: "blue" }] });
    expect(run("show_original", select, [[red, blue], [red], []])).toEqual({ kind: "list", items: ["Red", "Blue", "Red"] });
    expect(run("show_unique", select, [[red, blue], [red]])).toEqual({ kind: "list", items: ["Red", "Blue"] });
    expect(run("count_values", select, [[red, blue], [red]])).toEqual(num(3));
    const person = prop("person");
    expect(run("show_original", person, [["01950000-0000-7000-8000-00000000000a"]])).toEqual({ kind: "list", items: ["Ann"] });
    expect(run("show_original", prop("text"), [[{ text: "hi" }], null])).toEqual({ kind: "list", items: ["hi"] });
  });

  it("counts a ranged date up to its end", () => {
    const date = prop("date");
    const values = [{ start: "2026-01-01", end: "2026-01-10" }];
    expect(run("earliest_date", date, values)).toEqual({ kind: "date", value: { start: "2026-01-01" } });
    expect(run("latest_date", date, values)).toEqual({ kind: "date", value: { start: "2026-01-10" } });
    expect(run("date_range", date, values)).toEqual(num(9));
  });

  it("finds the earliest and latest date and the days between, in the value's zone", () => {
    const date = prop("date");
    const values = [{ start: "2026-03-05" }, null, { start: "2026-03-01", end: "2026-03-09" }];
    expect(run("earliest_date", date, values)).toEqual({ kind: "date", value: { start: "2026-03-01" } });
    expect(run("latest_date", date, values)).toEqual({ kind: "date", value: { start: "2026-03-09" } });
    expect(run("date_range", date, values)).toEqual(num(8));
    expect(run("date_range", date, [])).toEqual(num(null));
    // 20:00Z and 04:00Z the next day: one day apart in UTC, the same day in New York and in India.
    const instants = [{ start: "2026-03-01T20:00:00.000Z" }, { start: "2026-03-02T04:00:00.000Z" }];
    expect(run("date_range", date, instants)).toEqual(num(1));
    expect(run("date_range", date, instants, "America/New_York")).toEqual(num(0));
    expect(run("date_range", date, instants, "Asia/Kolkata")).toEqual(num(0));
  });

  it("allows functions by target type, never over relations, rollups or unknown types", () => {
    expect(rollupFunctionsFor("number")).toContain("sum");
    expect(rollupFunctionsFor("text")).not.toContain("sum");
    expect(rollupFunctionsFor("date")).toContain("date_range");
    expect(rollupFunctionsFor("checkbox")).toContain("percent_checked");
    for (const type of ["relation", "rollup", "unknown"] as const) expect(rollupFunctionsFor(type)).toEqual([]);
    expect([...new Set(["number", "date", "checkbox"].flatMap((t) => rollupFunctionsFor(t as never)))].sort()).toEqual([...RollupFunction.options].sort());
  });

  it("reads an unknown function or version as an unknown definition", () => {
    for (const patch of [{ function: "mode" }, { rollupVersion: 2 }]) {
      const raw = rollup("sum");
      expect(parsePropertyDef({ ...raw, config: { ...raw.config, ...patch } }).type).toBe("unknown");
    }
  });
});

describe("rollup values in views", () => {
  const rid = (n: number) => RowId.parse(`01950000-0000-7000-8000-${String(n).padStart(12, "0")}`);
  const row = (n: number, value: RollupValue): QueryRow => ({ id: rid(n), createdTime: "2026-01-01T00:00:00Z", props: {}, computed: { [pid(2)]: value } });
  const ctx = { now: new Date("2026-01-01T00:00:00Z"), zone: "UTC", weekStart: 1 as const };
  const keep = (...[def, value, rule]: [PropertyDef, RollupValue, object]) =>
    matchesFilter(row(10, value), { type: "group", operator: "and", filters: [{ type: "property", propertyId: pid(2), ...rule } as never] }, { schema: schemaOf([def]), ctx });

  it("formats each kind and treats none as empty", () => {
    const def = rollup("sum");
    expect(formatValue(def, { kind: "number", value: 0.3333333, format: "percent" }, { zone: "UTC" })).toBe("33.33%");
    expect(formatValue(def, { kind: "number", value: 1234.5, format: "number_with_commas" }, { zone: "UTC" })).toBe("1,234.5");
    expect(formatValue(def, { kind: "list", items: ["a", "b"] }, { zone: "UTC" })).toBe("a, b");
    expect(formatValue(def, { kind: "none" }, { zone: "UTC" })).toBe("");
    expect(isEmptyValue(def, { kind: "number", value: 0 })).toBe(false);
    for (const empty of [{ kind: "none" }, { kind: "list", items: [] }, { kind: "date", value: null }]) expect(isEmptyValue(def, empty)).toBe(true);
    expect(getValue(row(1, { kind: "number", value: 2 }), pid(2), schemaOf([def]))).toEqual({ kind: "number", value: 2 });
  });

  it("filters by the computed number, date or text", () => {
    const three: RollupValue = { kind: "number", value: 3 };
    expect(keep(rollup("sum"), three, { operator: "number_greater_than", value: { type: "exact", value: 2 } })).toBe(true);
    expect(keep(rollup("sum"), three, { operator: "number_greater_than", value: { type: "exact", value: 3 } })).toBe(false);
    const half: RollupValue = { kind: "number", value: 0.5, format: "percent" };
    expect(keep(rollup("percent_empty"), half, { operator: "number_equals", value: { type: "exact", value: 50 } })).toBe(true);
    expect(keep(rollup("latest_date"), { kind: "date", value: { start: "2026-02-01" } }, { operator: "date_is_after", value: { type: "exact", value: "2026-01-01" } })).toBe(true);
    expect(keep(rollup("show_original"), { kind: "list", items: ["Red", "Blue"] }, { operator: "string_contains", value: { type: "exact", value: "blu" } })).toBe(true);
    expect(keep(rollup("sum"), { kind: "none" }, { operator: "is_empty" })).toBe(true);
  });

  it("sorts by the computed value with empty ones last", () => {
    const def = rollup("sum");
    const rows = [row(1, { kind: "none" }), row(2, { kind: "number", value: 10 }), row(3, { kind: "number", value: 2 })];
    const sorted = sortRowsWith(rows, [{ propertyId: pid(2), direction: "ascending" }], { schema: schemaOf([def]) });
    expect(sorted.map((r) => r.id)).toEqual([rid(3), rid(2), rid(1)]);
  });
});
