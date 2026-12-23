import { describe, expect, it } from "vitest";
import { mapNotionProperties } from "./properties.ts";
import { mapNotionRow } from "./rows.ts";

describe("notion-api: multi-select, email and phone", () => {
  it("maps the property definitions", () => {
    const mapped = mapNotionProperties({
      Tags: { type: "multi_select", multi_select: { options: [{ id: "1", name: "A", color: "red" }] } },
      Mail: { type: "email", email: {} },
      Call: { type: "phone_number", phone_number: {} },
    });
    expect(mapped).toMatchObject([
      { name: "Tags", type: "multi_select", options: [{ name: "A", color: "red" }] },
      { name: "Mail", type: "email", notionType: "email" },
      { name: "Call", type: "phone", notionType: "phone_number" },
    ]);
  });

  it("reads the row values", () => {
    const row = mapNotionRow({
      id: "00000000-0000-4000-8000-000000000201",
      created_time: "2026-12-01T00:00:00.000Z",
      properties: {
        Tags: { type: "multi_select", multi_select: [{ name: "A" }, { name: "B" }] },
        Mail: { type: "email", email: "a@b.test" },
        Call: { type: "phone_number", phone_number: null },
      },
    });
    expect(row.props).toEqual({
      Tags: { type: "options", names: ["A", "B"] },
      Mail: { type: "plain", value: "a@b.test" },
      Call: { type: "plain", value: null },
    });
  });
});

describe("notion-api: rollup", () => {
  const rollup = (fn: string) => ({ type: "rollup", rollup: { relation_property_name: "Sub", rollup_property_name: "Hours", function: fn } });

  it("renames the functions that differ and leaves one we lack unsupported", () => {
    const mapped = mapNotionProperties({ a: rollup("count"), b: rollup("unique"), c: rollup("empty"), d: rollup("not_empty"), e: rollup("sum"), f: rollup("count_per_group") });
    expect(mapped.map((p) => p.rollup?.function ?? p.type)).toEqual(["count_all", "count_unique", "count_empty", "count_not_empty", "sum", "unsupported"]);
    expect(mapped[0]).toMatchObject({ type: "rollup", rollup: { relation: "Sub", property: "Hours" } });
  });
});
