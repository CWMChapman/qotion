import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { CollectionId, ViewId, type CollectionId as CollectionIdType, type NotionExport } from "@tn/core/contracts";
import { groupRows, runQuery, schemaOf, type QueryRow } from "@tn/core/domain";
import { parseViewConfig } from "@tn/core/contracts";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import type { ServiceCtx } from "../../db/ctx.ts";
import type { RowService } from "../content/index.ts";
import { seedWorkspace, userCtx } from "../workspaces/test-helpers.ts";
import { loadFixtureExport } from "./sources/fixture.ts";
import { startImportHarness, type ImportHarness } from "./__parity__/harness.ts";
import { notionExternalId } from "./upsert/refs.ts";

const here = dirname(fileURLToPath(import.meta.url));
const THIS_WEEK_ID = "00000000-0000-4000-8000-000000000104";
const BY_CHANNEL_ID = "00000000-0000-4000-8000-000000000105";

const Parity = z.object({ v: z.literal(1), view: z.string(), now: z.string(), zone: z.string(), ids: z.array(z.string()) });

const db = getTestDb();
let h: ImportHarness;
let fixture: NotionExport;
let parity: z.infer<typeof Parity>;

beforeAll(async () => {
  fixture = await loadFixtureExport();
  parity = Parity.parse(JSON.parse(await readFile(join(here, "__parity__", "this-week.json"), "utf8")));
  h = await startImportHarness();
}, 120_000);

afterAll(async () => {
  await h.close();
  await closeTestDb();
});

async function listAllRows(rows: RowService, ctx: ServiceCtx, collectionId: CollectionIdType) {
  const out: Awaited<ReturnType<RowService["list"]>>["rows"] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await rows.list(ctx, { collectionId, limit: 1000, ...(cursor === undefined ? {} : { cursor }) });
    out.push(...page.rows);
    if (page.nextCursor === null || page.rows.length === 0) break;
    cursor = page.nextCursor;
  }
  return out;
}

describe("importer parity", () => {
  it("evaluates the imported Next 7 Days view to the Notion ids and groups By Category into 7 groups", async () => {
    const ws = await seedWorkspace(db);
    const ctx = userCtx({ userId: ws.userId, workspaceId: ws.workspaceId });
    await h.importer.run(ctx, {
      source: fixture,
      workspaceId: ws.workspaceId,
      teamId: ws.teamId,
      dryRun: false,
      refreshBodies: false,
      refreshViews: false,
    });

    const collectionRef = await h.externalRefs.find(ws.workspaceId, "collection", notionExternalId(fixture.database.id));
    expect(collectionRef).not.toBeNull();
    const collectionId = CollectionId.parse(collectionRef!.targetId);
    const bundle = await h.collections.get(ctx, { collectionId });
    const rows = await listAllRows(h.rows, ctx, collectionId);
    const queryRows: QueryRow[] = rows.map((row) => ({ id: row.id, createdTime: row.createdAt, props: row.props }));
    const schema = schemaOf(bundle.properties.map((p) => p.def));

    const thisWeekRef = await h.externalRefs.find(ws.workspaceId, "view", THIS_WEEK_ID);
    const thisWeek = bundle.views.find((v) => v.config.id === ViewId.parse(thisWeekRef!.targetId));
    expect(thisWeek).toBeDefined();
    const thisWeekConfig = parseViewConfig(thisWeek!.config);
    const result = runQuery(queryRows, schema, {
      filter: thisWeekConfig.filter,
      sorts: thisWeekConfig.sorts,
      ctx: { now: new Date(parity.now), zone: parity.zone, weekStart: 1 },
    });
    const rowRefs = await h.externalRefs.findAll(ws.workspaceId, "row");
    const byTarget = new Map<string, string>();
    for (const ref of rowRefs.values()) byTarget.set(ref.targetId, ref.externalId);
    const ids = result.map((row) => byTarget.get(row.id));
    expect(parity.ids.length).toBeGreaterThan(0);
    expect(ids).toEqual(parity.ids);

    const channelRef = await h.externalRefs.find(ws.workspaceId, "view", BY_CHANNEL_ID);
    const channelView = bundle.views.find((v) => v.config.id === ViewId.parse(channelRef!.targetId));
    expect(channelView).toBeDefined();
    const channelConfig = parseViewConfig(channelView!.config);
    expect(channelConfig.group).toBeDefined();
    expect(groupRows(queryRows, channelConfig.group!, { schema })).toHaveLength(7);
  }, 120_000);
});
