import { PropertyDef, PropertyId, RowId, parsePropertyDef, validatePropertyValue } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { matchesFilter } from "../query/filter.ts";
import { sortRowsWith } from "../query/sort.ts";
import { type QueryRow, schemaOf } from "../query/types.ts";
import { compareValuesWith, isEmptyValue } from "./compare.ts";
import { formatValue } from "./format.ts";

const rid = (n: number) => RowId.parse(`01950000-0000-7000-8000-${String(n).padStart(12, "0")}`);
const [alpha, beta, hidden] = [rid(1), rid(2), rid(3)];
const PID = PropertyId.parse("01950000-0000-7000-8000-000000000090");
const def = (limit: "one" | "no_limit" = "no_limit") =>
  PropertyDef.parse({ v: 1, id: PID, name: "Rel", type: "relation", config: { targetCollectionId: rid(9), limit } });
const related = new Map([[alpha, "Alpha"], [beta, "Beta"]]);

describe("relation values", () => {
  it("validates ids once and at most 100", () => {
    expect(validatePropertyValue(def(), [alpha, beta]).ok).toBe(true);
    for (const bad of [[alpha, alpha], ["x"], alpha, Array.from({ length: 101 }, (_, i) => rid(i + 10))]) {
      expect(validatePropertyValue(def(), bad).ok).toBe(false);
    }
    // The one-page limit depends on the stored value, so the rows service checks it.
    expect(validatePropertyValue(def("one"), [alpha, beta]).ok).toBe(true);
  });

  it("formats readable titles only and treats no ids as empty", () => {
    expect(formatValue(def(), [beta, hidden, alpha], { zone: "UTC", related })).toBe("Beta, Alpha");
    expect(isEmptyValue(def(), [])).toBe(true);
    expect(isEmptyValue(def(), [hidden])).toBe(false);
  });

  it("sorts by first readable title, unreadable last, then count", () => {
    const sort = (a: unknown, b: unknown) => compareValuesWith(def(), [a, b], { related });
    expect(sort([alpha], [beta])).toBeLessThan(0);
    expect(sort([hidden, beta], [alpha])).toBeGreaterThan(0);
    expect(sort([hidden], [beta])).toBeGreaterThan(0);
    expect(sort([alpha, beta], [alpha])).toBeGreaterThan(0);
    const row = (n: number, ids: unknown): QueryRow => ({ id: rid(n), createdTime: "2026-01-01T00:00:00Z", props: { [PID]: ids } });
    const sorted = sortRowsWith([row(20, []), row(21, [beta]), row(22, [alpha])], [{ propertyId: PID, direction: "ascending" }], { schema: schemaOf([def()]), related });
    expect(sorted.map((r) => r.id)).toEqual([rid(22), rid(21), rid(20)]);
  });

  it.each([
    ["relation_contains", alpha, [alpha, beta], true],
    ["relation_contains", alpha, [beta], false],
    ["relation_does_not_contain", alpha, [beta], true],
    ["relation_does_not_contain", alpha, [alpha], false],
    ["relation_does_not_contain", alpha, [], true],
    ["relation_contains", undefined, [], true],
    ["is_empty", undefined, [], true],
    ["is_not_empty", undefined, [alpha], true],
  ] as const)("filter %s %s on %j", (...[operator, target, value, expected]) => {
    const rule = { type: "property" as const, propertyId: PID, operator, ...(target === undefined ? {} : { value: { type: "row" as const, rowId: target } }) };
    const row: QueryRow = { id: rid(30), createdTime: "2026-01-01T00:00:00Z", props: { [PID]: value } };
    const ctx = { now: new Date("2026-01-01T00:00:00Z"), zone: "UTC", weekStart: 1 as const };
    expect(matchesFilter(row, { type: "group", operator: "and", filters: [rule] }, { schema: schemaOf([parsePropertyDef(def())]), ctx })).toBe(expected);
  });
});
