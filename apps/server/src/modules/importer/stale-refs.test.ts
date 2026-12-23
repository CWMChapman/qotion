import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PageId, PropertyId, type NotionExport } from "@tn/core/contracts";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import { seedWorkspace, userCtx } from "../workspaces/test-helpers.ts";
import { loadFixtureExport } from "./sources/fixture.ts";
import { startImportHarness, type ImportHarness } from "./__parity__/harness.ts";
import { notionExternalId, propertyExternalId } from "./upsert/refs.ts";

const db = getTestDb();
let h: ImportHarness;
let fixture: NotionExport;

beforeAll(async () => {
  fixture = await loadFixtureExport();
  h = await startImportHarness();
}, 120_000);

afterAll(async () => {
  await h.close();
  await closeTestDb();
});

describe("stale refs (F11)", () => {
  it("skips trashed targets, recreates purged rows and never resurrects a soft-deleted property", async () => {
    const ws = await seedWorkspace(db);
    const ctx = userCtx({ userId: ws.userId, workspaceId: ws.workspaceId });
    const run = (dryRun: boolean) =>
      h.importer.run(ctx, {
        source: fixture,
        workspaceId: ws.workspaceId,
        teamId: ws.teamId,
        dryRun,
        refreshBodies: false,
        refreshViews: false,
      });

    await run(false);
    const dbId = notionExternalId(fixture.database.id);
    const first = fixture.rows[0]!;
    const second = fixture.rows[1]!;
    const freshCtx = () => userCtx({ userId: ws.userId, workspaceId: ws.workspaceId });
    const rowR = await h.externalRefs.find(ws.workspaceId, "row", notionExternalId(first.id));
    const rowS = await h.externalRefs.find(ws.workspaceId, "row", notionExternalId(second.id));
    expect(rowR).not.toBeNull();
    expect(rowS).not.toBeNull();

    await h.pages.trash(freshCtx(), { pageId: PageId.parse(rowR!.targetId) });
    const trashedRun = await run(false);
    expect(trashedRun.rows.skipped).toBe(1);
    expect(trashedRun.warnings.some((w) => w.includes("is in trash"))).toBe(true);
    const trashedFacts = await h.pagesPort.getFacts(PageId.parse(rowR!.targetId));
    expect(trashedFacts?.trashedAt).not.toBeNull();

    await h.pages.trash(freshCtx(), { pageId: PageId.parse(rowS!.targetId) });
    await h.pages.deleteForever(freshCtx(), { pageId: PageId.parse(rowS!.targetId) });
    const purgedRun = await run(false);
    expect(purgedRun.rows.created).toBe(1);
    expect(purgedRun.rows.skipped).toBe(1);
    const repointed = await h.externalRefs.find(ws.workspaceId, "row", notionExternalId(second.id));
    expect(repointed?.targetId).not.toBe(rowS!.targetId);
    expect(repointed?.meta?.generation).toBe(1);

    const brief = await h.externalRefs.find(ws.workspaceId, "property", propertyExternalId(dbId, "Summary"));
    expect(brief).not.toBeNull();
    await h.properties.remove(freshCtx(), { propertyId: PropertyId.parse(brief!.targetId) });
    const propertyRun = await run(false);
    expect(propertyRun.properties.skipped).toBeGreaterThanOrEqual(1);
    expect(propertyRun.warnings.some((w) => w.includes("property Summary is in trash"))).toBe(true);

    const dry = await run(true);
    expect(dry.dryRun).toBe(true);
    const final = await run(false);
    expect(final.dryRun).toBe(false);
    expect(final.rows.created).toBe(0);
  }, 180_000);
});
