import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CollectionId, parseNotionExport, type NotionExport } from "@tn/core/contracts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { seedWorkspace, userCtx } from "../../workspaces/test-helpers.ts";
import { startImportHarness, type ImportHarness } from "../__parity__/harness.ts";
import { notionExternalId } from "./refs.ts";

type Linked = { name: string; to: string; pair: string; links: string[] };

const database = (id: string, title: string, relation: Linked): NotionExport =>
  parseNotionExport({
    v: 1,
    source: "fixture",
    database: { id, title },
    properties: [
      { name: "Name", type: "title", notionType: "title" },
      { name: relation.name, type: "relation", notionType: "relation", relation: { targetNotionDatabaseId: relation.to, pairPropertyName: relation.pair } },
    ],
    views: [],
    rows: [
      {
        id: `${id}row`,
        createdTime: "2026-01-01T00:00:00Z",
        props: { Name: { type: "rich_text", spans: [{ text: title }] }, [relation.name]: { type: "relation", notionPageIds: relation.links } },
      },
    ],
    bodies: {},
  });

const tasks = database("dbtasks", "Tasks", { name: "Project", to: "dbprojects", pair: "Tasks", links: ["dbprojectsrow", "elsewhere"] });
const projects = database("dbprojects", "Projects", { name: "Tasks", to: "dbtasks", pair: "Project", links: ["dbtasksrow"] });

let h: ImportHarness;

beforeAll(async () => {
  h = await startImportHarness();
}, 120_000);

afterAll(async () => {
  await h.close();
  await closeTestDb();
});

describe("importing relations", () => {
  it("links the two databases once both are imported, and reports what is outside the import", async () => {
    const ws = await seedWorkspace(getTestDb());
    const ctx = userCtx({ userId: ws.userId, workspaceId: ws.workspaceId });
    const run = (source: NotionExport, dryRun = false) =>
      h.importer.run(ctx, { source, workspaceId: ws.workspaceId, teamId: ws.teamId, dryRun, refreshBodies: false, refreshViews: false });
    const read = async (source: NotionExport) => {
      const ref = await h.externalRefs.find(ws.workspaceId, "collection", notionExternalId(source.database.id));
      const collectionId = CollectionId.parse(ref?.targetId);
      const bundle = await h.collections.get(ctx, { collectionId });
      const relation = bundle.properties.find((p) => p.def.type === "relation")?.def;
      const [row] = (await h.rows.list(ctx, { collectionId, limit: 10 })).rows;
      return { collectionId, relation, row };
    };

    const alone = await run(tasks);
    expect(alone.unsupported.map((u) => u.name)).toEqual(["Project"]);
    expect(alone.warnings.join("\n")).toContain("property Project was not imported");
    expect(alone.warnings.join("\n")).toContain("import it, then import this one again");

    await run(projects);
    const reverse = await read(projects);
    const first = await read(tasks);
    expect(reverse.relation).toMatchObject({ config: { targetCollectionId: first.collectionId, pair: null } });

    const again = await run(tasks);
    const [made, other] = [await read(tasks), await read(projects)];
    expect(made.relation).toMatchObject({ name: "Project", config: { targetCollectionId: other.collectionId, pair: { propertyId: other.relation?.id } } });
    expect(made.row?.props[made.relation!.id]).toEqual([other.row?.id]);
    expect(other.row?.props[other.relation!.id]).toEqual([made.row?.id]);
    expect(again.warnings).toContain('1 linked pages in "Project" are not part of the import and were left out');
    expect((await run(tasks)).rows.updated).toBe(0);
  }, 120_000);
});

const plan = database("dbplan", "Plan", { name: "Sub", to: "dbplan", pair: "Parent", links: [] });
const hours = parseNotionExport({
  ...plan,
  properties: [
    // Listed before what it reads, over a relation of its own database: the planned ids must become the minted ones.
    { name: "Total", type: "rollup", notionType: "rollup", rollup: { relation: "Sub", property: "Hours", function: "sum" } },
    ...plan.properties,
    { name: "Hours", type: "number", notionType: "number" },
  ],
});
const summary = parseNotionExport({
  ...database("dbsummary", "Summary", { name: "Plans", to: "dbplan", pair: "Summary", links: [] }),
  properties: [
    { name: "Name", type: "title", notionType: "title" },
    { name: "Plans", type: "relation", notionType: "relation", relation: { targetNotionDatabaseId: "dbplan" } },
    { name: "Plan hours", type: "rollup", notionType: "rollup", rollup: { relation: "Plans", property: "Hours", function: "sum" } },
    { name: "Lost", type: "rollup", notionType: "rollup", rollup: { relation: "Plans", property: "Gone", function: "sum" } },
  ],
});

describe("importing rollups", () => {
  it("points a rollup at the stored relation and property, in its own database and in a linked one", async () => {
    const ws = await seedWorkspace(getTestDb());
    const ctx = userCtx({ userId: ws.userId, workspaceId: ws.workspaceId });
    const run = (source: NotionExport) =>
      h.importer.run(ctx, { source, workspaceId: ws.workspaceId, teamId: ws.teamId, dryRun: false, refreshBodies: false, refreshViews: false });
    const defs = async (source: NotionExport) => {
      const ref = await h.externalRefs.find(ws.workspaceId, "collection", notionExternalId(source.database.id));
      const bundle = await h.collections.get(ctx, { collectionId: CollectionId.parse(ref?.targetId) });
      return new Map(bundle.properties.map((p) => [p.def.name, p.def]));
    };

    await run(hours);
    const own = await defs(hours);
    expect(own.get("Total")).toMatchObject({ type: "rollup", config: { relationPropertyId: own.get("Sub")?.id, targetPropertyId: own.get("Hours")?.id } });

    const report = await run(summary);
    const other = await defs(summary);
    expect(other.get("Plan hours")).toMatchObject({ type: "rollup", config: { relationPropertyId: other.get("Plans")?.id, targetPropertyId: own.get("Hours")?.id } });
    expect(report.unsupported.map((p) => p.name)).toEqual(["Lost"]);
    expect(report.warnings.join("\n")).toContain("rolled-up property or calculation is not supported");
  }, 120_000);
});

