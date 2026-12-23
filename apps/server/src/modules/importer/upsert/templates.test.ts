import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { NotionExport } from "@tn/core/contracts";
import { CollectionId, PageId, RowId } from "@tn/core/contracts";
import { closeTestDb } from "../../../../test/harness/db.ts";
import { loadFixtureExport } from "../sources/fixture.ts";
import { startImportHarness, type ImportHarness } from "../__parity__/harness.ts";

let h: ImportHarness;
let source: NotionExport;

beforeAll(async () => {
  const fixture = await loadFixtureExport();
  source = {
    ...fixture,
    rows: fixture.rows.slice(0, 1),
    templates: [
      { id: "tpl-1", name: "New Task", isDefault: true, icon: "🧪", props: {} },
      { id: "tpl-2", name: "New page", isDefault: false, props: {} },
    ],
    bodies: { "tpl-1": [{ type: "heading", level: 1, content: [{ type: "text", text: "To Do" }] }] },
  };
  h = await startImportHarness();
}, 120_000);

afterAll(async () => {
  await h.close();
  await closeTestDb();
});

describe("importing database templates", () => {
  it("creates them in order with icon and default, and a second run adds nothing", async () => {
    const input = { source, workspaceId: h.workspaceId, teamId: h.teamId, dryRun: false, refreshBodies: false, refreshViews: false };
    const first = await h.importer.run(h.ctx, input);
    const collectionId = CollectionId.parse(first.collection.collectionId);
    const list = await h.collections.listTemplates(h.ctx, { collectionId });
    expect(list.templates.map((t) => [t.title, t.icon])).toEqual([["New Task", "🧪"], ["New page", null]]);
    expect(list.defaultTemplateId).toBe(list.templates[0]?.id);
    expect(first.bodies.written).toBe(1);

    // A row made from the imported default carries its icon.
    const made = await h.rows.create({ ...h.ctx, clientMutationId: "row-from-template" }, { collectionId, templateId: PageId.parse(list.templates[0]?.id) });
    expect(made.row.icon).toBe("🧪");
    const read = await h.rows.list(h.ctx, { collectionId, limit: 100, ids: [RowId.parse(made.row.id)] });
    expect(read.rows[0]?.icon).toBe("🧪");

    await h.importer.run(h.ctx, input);
    expect((await h.collections.listTemplates(h.ctx, { collectionId })).templates).toHaveLength(2);

    // A refresh takes Notion's default again.
    await h.collections.setDefaultTemplate({ ...h.ctx, clientMutationId: "no-default" }, { collectionId, templateId: null, scope: "all" });
    await h.importer.run(h.ctx, { ...input, refreshBodies: true });
    expect((await h.collections.listTemplates(h.ctx, { collectionId })).defaultTemplateId).toBe(list.templates[0]?.id);

    // Reorder: the second one goes first.
    const [one, two] = list.templates;
    const moved = await h.collections.moveTemplate({ ...h.ctx, clientMutationId: "move-1" }, { collectionId, templateId: PageId.parse(two?.id), afterTemplateId: null });
    expect(moved.templates.map((t) => t.id)).toEqual([two?.id, one?.id]);
  }, 60_000);
});
