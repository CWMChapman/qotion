import { type PropertyDefParsed, PropertyId } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { calculate } from "./calc.ts";

const num: PropertyDefParsed = { v: 1, id: PropertyId.parse("00000000-0000-4000-8000-000000000001"), name: "N", type: "number", config: { format: "number" } };

describe("calculate", () => {
  it("counts and does number maths over a column", () => {
    const column = { values: [1, 4, 4, null], zone: "UTC" };
    const run = (kind: Parameters<typeof calculate>[0]) => calculate(kind, num, column);
    expect(["count_all", "count_values", "count_unique", "count_empty", "percent_not_empty", "sum", "average", "median", "range"].map((k) => run(k as never))).toEqual(["4", "3", "2", "1", "75%", "9", "3", "4", "3"]);
  });

  it("counts a person column person by person, whatever the order", () => {
    const owner: PropertyDefParsed = { v: 1, id: num.id, name: "Owner", type: "person", config: {} };
    const a = "01950000-0000-7000-8000-000000000001";
    const b = "01950000-0000-7000-8000-000000000002";
    const column = { values: [[a, b], [b, a], [a], []], zone: "UTC" };
    expect([calculate("count_values", owner, column), calculate("count_unique", owner, column)]).toEqual(["5", "2"]);
  });
});
