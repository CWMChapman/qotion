import { OptionId, PropertyId, type PropertyDef, ViewId, parsePropertyValue, validatePropertyValue } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { matchesFilter } from "../query/filter.ts";
import { schemaOf } from "../query/types.ts";
import { coerceValue } from "./coerce.ts";
import { compareValues } from "./compare.ts";
import { formatValue } from "./format.ts";

const A = OptionId.parse("00000000-0000-4000-8000-00000000000a");
const B = OptionId.parse("00000000-0000-4000-8000-00000000000b");
const ID = PropertyId.parse("00000000-0000-4000-8000-000000000001");
const options = [{ id: A, name: "Red", color: "red" as const }, { id: B, name: "Blue", color: "blue" as const }];
const tags: PropertyDef = { v: 1, id: ID, name: "Tags", type: "multi_select", config: { options } };
const text: PropertyDef = { v: 1, id: ID, name: "Tags", type: "text", config: {} };
const select: PropertyDef = { v: 1, id: ID, name: "Tags", type: "select", config: { options } };

describe("multi_select", () => {
  it("validates strictly and reads tolerantly", () => {
    expect(validatePropertyValue(tags, [B, A])).toEqual({ ok: true, value: [B, A] });
    expect(validatePropertyValue(tags, [A, A]).ok).toBe(false);
    expect(validatePropertyValue(tags, [ViewId.parse("00000000-0000-4000-8000-0000000000ff")]).ok).toBe(false);
    expect(parsePropertyValue(tags, [A, "junk", A])).toEqual([A]);
    expect(parsePropertyValue(tags, "junk")).toBeNull();
  });

  it("formats, sorts and converts to and from text and select", () => {
    expect(formatValue(tags, [B, A], { zone: "UTC" })).toBe("Blue, Red");
    expect(compareValues(tags, [A], [A, B])).toBeLessThan(0);
    expect(compareValues(tags, [], [A])).toBeGreaterThan(0);
    expect(coerceValue(text, tags, [{ text: "blue, red" }])).toEqual([B, A]);
    expect(coerceValue(tags, select, [B, A])).toBe(B);
    expect(coerceValue(select, tags, A)).toEqual([A]);
  });

  it("filters by contains and does not contain", () => {
    const row = { id: "r" as never, createdTime: "2026-01-01T00:00:00.000Z", props: { [ID]: [A] } };
    const match = (operator: "enum_is" | "enum_is_not", optionId: OptionId) =>
      matchesFilter(row, { type: "group", operator: "and", filters: [{ type: "property", propertyId: ID, operator, value: { type: "option", optionId } }] }, { schema: schemaOf([tags]), ctx: { now: new Date("2026-01-01T00:00:00.000Z"), zone: "UTC", weekStart: 1 } });
    expect([match("enum_is", A), match("enum_is", B), match("enum_is_not", B)]).toEqual([true, false, true]);
  });
});
