import { type PropertyId } from "@tn/core/contracts";
import { type QueryContext, groupRows, optionsOf, runQuery, schemaOf } from "@tn/core/domain";
import { describe, expect, it } from "vitest";
import { FIXTURE_DB, FIXTURE_ZONE } from "./adapter.ts";

const ctx: QueryContext = { now: new Date("2026-12-09T10:00:00.000Z"), zone: FIXTURE_ZONE, weekStart: 0 };
const schema = schemaOf(FIXTURE_DB.properties);

function ids(rows: ReadonlyArray<{ id: string }>): string[] {
  return rows.map((r) => r.id);
}

function optionName(propertyId: PropertyId, optionId: string): string {
  const def = schema.get(propertyId);
  return optionsOf(def).find((o) => o.id === optionId)?.name ?? "";
}

describe("query engine over the fixture views", () => {
  describe.each(FIXTURE_DB.views.map((v) => [v.name, v] as const))("view %s", (_name, view) => {
    const query = () => runQuery(FIXTURE_DB.rows, schema, { ctx, sorts: view.sorts, ...(view.filter ? { filter: view.filter } : {}) });

    it("returns the same row ids in the same order", () => {
      expect(ids(query())).toMatchSnapshot();
    });

    it("groups rows the same way", () => {
      const group = view.group;
      if (group === undefined) return;
      const groups = groupRows(query(), group, { schema }).map((g): [string, string[]] => [
        g.key === "__empty" ? "" : optionName(group.propertyId, g.key),
        ids(g.rows),
      ]);
      expect(groups).toMatchSnapshot();
    });
  });

  it("Next 7 Days is non-empty at the fixed instant", () => {
    const thisWeek = FIXTURE_DB.views.find((v) => v.name === "Next 7 Days");
    const rows = runQuery(FIXTURE_DB.rows, schema, { ctx, ...(thisWeek?.filter ? { filter: thisWeek.filter } : {}) });
    expect(rows.length).toBeGreaterThan(0);
  });
});
