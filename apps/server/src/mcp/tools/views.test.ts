import { CollectionId } from "@tn/core/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { closeTestDb } from "../../../test/harness/db.ts";
import { createMcpTestEnv } from "../../../test/harness/mcp.ts";
import type { AppError } from "../../errors.ts";
import { createDatabase } from "./create-database.ts";
import { createView } from "./create-view.ts";
import { fetch } from "./fetch.ts";
import { updateView } from "./update-view.ts";

afterAll(async () => {
  await closeTestDb();
});

type Env = Awaited<ReturnType<typeof createMcpTestEnv>>;
const invalid = { code: "VALIDATION_FAILED" } satisfies Partial<AppError>;

async function seedDatabase(t: Env): Promise<string> {
  const created = await createDatabase.run(t.env, {
    parent: { team_id: t.teamId },
    title: "Tasks",
    inline: false,
    properties: [
      { name: "Stage", type: "select", options: [{ name: "Next" }, { name: "Done" }] },
      { name: "Tags", type: "multi_select", options: [{ name: "ui" }] },
      { name: "State", type: "status" },
      { name: "Due", type: "date" },
      { name: "Start", type: "date" },
      { name: "Notes", type: "text" },
    ],
  });
  return created.id;
}

async function viewEntry(t: Env, databaseId: string, viewId: string) {
  const fetched = await fetch.run(t.env, { id: databaseId });
  const entry = fetched.views?.find((v) => v.id === viewId);
  if (entry === undefined) throw new Error("view missing from fetch");
  return entry;
}

describe("MCP view settings (create_view, update_view, fetch)", () => {
  it("create_view stores visible properties, widths, quick filters, group and card settings; fetch round-trips them", async () => {
    const t = await createMcpTestEnv();
    try {
      const databaseId = await seedDatabase(t);
      const settings = {
        filter: { operator: "and" as const, filters: [{ property: "Stage", operator: "enum_is" as const, value: "Done" }] },
        sorts: [{ property: "Due", direction: "descending" as const }],
        group_by: { property: "State", hide_empty: true, sort: "descending" as const },
        visible_properties: ["Name", "State", "Due"],
        widths: { Name: 320, Due: 140 },
        quick_filters: [
          { property: "Stage", operator: "enum_is" as const },
          { property: "Tags", operator: "enum_is" as const },
          { property: "State", operator: "status_is_group" as const },
        ],
        card_layout: "compact" as const,
        card_size: "large" as const,
        card_preview: { type: "page_content" as const },
        color_columns: true,
      };
      const view = await createView.run(t.env, { database_id: databaseId, name: "Board", type: "board", ...settings });

      const entry = await viewEntry(t, databaseId, view.id);
      expect(entry).toEqual({ id: view.id, name: "Board", type: "board", ...settings });

      // What fetch returns is accepted back as input and changes nothing.
      const { name, filter, sorts, group_by, visible_properties, widths, quick_filters, card_layout, card_size, card_preview, color_columns } = entry;
      const input = { name, filter, sorts, group_by, visible_properties, widths, quick_filters, card_layout, card_size, card_preview, color_columns };
      await updateView.run(t.env, { view_id: view.id, ...input });
      expect(await viewEntry(t, databaseId, view.id)).toEqual(entry);
    } finally {
      await t.close();
    }
  });

  it("create_view shows every property in schema order by default", async () => {
    const t = await createMcpTestEnv();
    try {
      const databaseId = await seedDatabase(t);
      const view = await createView.run(t.env, { database_id: databaseId, name: "All", type: "table" });
      const ctx = await t.env.ctxFor(t.workspace.id);
      const col = await t.env.services.collection(ctx, CollectionId.parse(databaseId));
      const stored = col.views.find((v) => v.id === view.id);
      expect(stored?.config.visible).toEqual(col.properties.map((p) => p.def.id));
      expect((await viewEntry(t, databaseId, view.id)).visible_properties).toEqual(col.properties.map((p) => p.def.name));
    } finally {
      await t.close();
    }
  });

  it("rejects a quick-filter operator that does not fit the property type", async () => {
    const t = await createMcpTestEnv();
    try {
      const databaseId = await seedDatabase(t);
      const base = { database_id: databaseId, name: "Bad", type: "table" as const };
      await expect(createView.run(t.env, { ...base, quick_filters: [{ property: "Stage", operator: "status_is_group" }] })).rejects.toMatchObject(invalid);
      await expect(createView.run(t.env, { ...base, quick_filters: [{ property: "State", operator: "enum_is" }] })).rejects.toMatchObject(invalid);
      await expect(createView.run(t.env, { ...base, quick_filters: [{ property: "Notes", operator: "enum_is" }] })).rejects.toMatchObject(invalid);
      await expect(createView.run(t.env, { ...base, visible_properties: ["Due", "due"] })).rejects.toMatchObject(invalid);
    } finally {
      await t.close();
    }
  });

  it("update_view clears the filter and the grouping; a board view cannot lose its grouping", async () => {
    const t = await createMcpTestEnv();
    try {
      const databaseId = await seedDatabase(t);
      const view = await createView.run(t.env, {
        database_id: databaseId,
        name: "Filtered",
        type: "table",
        filter: { operator: "and", filters: [{ property: "Stage", operator: "enum_is", value: "Done" }] },
        group_by: "Stage",
      });
      await updateView.run(t.env, { view_id: view.id, filter: null });
      const afterFilter = await viewEntry(t, databaseId, view.id);
      expect(afterFilter.filter).toBeUndefined();
      expect(afterFilter.group_by).toEqual({ property: "Stage", hide_empty: false, sort: "manual" });

      await updateView.run(t.env, { view_id: view.id, group_by: null });
      expect((await viewEntry(t, databaseId, view.id)).group_by).toBeUndefined();

      const board = await createView.run(t.env, { database_id: databaseId, name: "Board", type: "board", group_by: "State" });
      await expect(updateView.run(t.env, { view_id: board.id, group_by: null })).rejects.toMatchObject(invalid);
      expect((await viewEntry(t, databaseId, board.id)).group_by).toBeDefined();
    } finally {
      await t.close();
    }
  });

  it("update_view changes date_property and group settings, and keeps quick filter ids and unset settings", async () => {
    const t = await createMcpTestEnv();
    try {
      const databaseId = await seedDatabase(t);
      const view = await createView.run(t.env, {
        database_id: databaseId,
        name: "Calendar",
        type: "calendar",
        date_property: "Due",
        quick_filters: [{ property: "Stage", operator: "enum_is" }],
        widths: { Name: 200 },
      });
      const ctx = await t.env.ctxFor(t.workspace.id);
      const storedQuick = async () => {
        const col = await t.env.services.collection(ctx, CollectionId.parse(databaseId));
        return col.views.find((v) => v.id === view.id)?.config.quickFilters;
      };
      const before = await storedQuick();

      await expect(updateView.run(t.env, { view_id: view.id, date_property: "Notes" })).rejects.toMatchObject(invalid);
      await updateView.run(t.env, {
        view_id: view.id,
        date_property: "Start",
        group_by: "Stage",
        quick_filters: [{ property: "Stage", operator: "enum_is" }],
      });

      const entry = await viewEntry(t, databaseId, view.id);
      expect(entry.date_property).toBe("Start");
      expect(entry.group_by).toEqual({ property: "Stage", hide_empty: false, sort: "manual" });
      expect(entry.widths).toEqual({ Name: 200 });
      expect(await storedQuick()).toEqual(before);

      await updateView.run(t.env, { view_id: view.id, group_by: { property: "Stage", hide_empty: true } });
      expect((await viewEntry(t, databaseId, view.id)).group_by).toEqual({ property: "Stage", hide_empty: true, sort: "manual" });
    } finally {
      await t.close();
    }
  });
});
