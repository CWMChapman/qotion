import { type PropertyDefParsed, RowId, ViewConfig, parsePropertyDef } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { type QueryRow, groupRows, schemaOf } from "./index.ts";

const uid = (n: number): string => `01950000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const def = (type: string, config: object = {}): PropertyDefParsed => parsePropertyDef({ v: 1, id: uid(1), name: "P", type, config });

function grouped(property: PropertyDefParsed, values: unknown[], sort: "manual" | "descending" = "manual") {
  const rows = values.map((value, i) => ({ id: RowId.parse(uid(10 + i)), props: value === undefined ? {} : { [property.id]: value } }) as unknown as QueryRow);
  const group = ViewConfig.shape.group.unwrap().parse({ propertyId: property.id, hideEmpty: false, sort });
  return groupRows(rows, group, { schema: schemaOf([property]), zone: "Asia/Kolkata" }).map((g) => [g.label ?? null, g.value ?? null, g.rows.length]);
}

describe("grouping by a property without options", () => {
  it("numbers sort numerically, with the empty group first", () => {
    expect(grouped(def("number", { format: "number" }), [10, 2, undefined, 2])).toEqual([[null, null, 1], ["2", 2, 2], ["10", 10, 1]]);
  });

  it("a checkbox always has both groups and no empty one", () => {
    expect(grouped(def("checkbox"), [undefined, false])).toEqual([["Unchecked", false, 2], ["Checked", true, 0]]);
  });

  it("dates group by day in the viewer's zone", () => {
    const out = grouped(def("date"), [{ start: "2026-12-01T20:00:00.000Z" }, { start: "2026-12-02" }, null], "descending");
    expect(out.map(([, value, count]) => [value, count])).toEqual([[null, 1], [{ start: "2026-12-02" }, 2]]);
  });

  it("text and url group by their exact text", () => {
    const text = [[{ type: "text", text: "b" }], [{ type: "text", text: "a" }], []];
    expect(grouped(def("url"), ["b", "a", ""]).map(([label]) => label)).toEqual([null, "a", "b"]);
    expect(grouped(def("text"), text).map(([, , count]) => count)).toEqual([1, 1, 1]);
  });
});
