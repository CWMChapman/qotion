import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CollectionId,
  type ImportReport,
  type NotionExport,
  type TeamId,
  type UserId,
  type WorkspaceId,
} from "@tn/core/contracts";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import { activity } from "../../db/tables.ts";
import type { ExternalRefsPort } from "../content/index.ts";
import { seedMember, seedWorkspace, userCtx } from "../workspaces/test-helpers.ts";
import { loadFixtureExport } from "./sources/fixture.ts";
import { startImportHarness, type ImportHarness } from "./__parity__/harness.ts";
import { notionExternalId } from "./upsert/refs.ts";
import type { ImportInput } from "./types.ts";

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

type Target = { workspaceId: WorkspaceId; teamId: TeamId; userId: UserId };

function inputOf(target: Target, extra: Partial<Pick<ImportInput, "dryRun" | "refreshBodies">> = {}): ImportInput {
  return {
    source: fixture,
    workspaceId: target.workspaceId,
    teamId: target.teamId,
    dryRun: extra.dryRun ?? false,
    refreshBodies: extra.refreshBodies ?? false,
    refreshViews: false,
  };
}

async function activityCount(workspaceId: WorkspaceId): Promise<number> {
  const rows = await db.orm.select({ id: activity.id }).from(activity).where(eq(activity.workspaceId, workspaceId));
  return rows.length;
}

function assertFixtureCounts(report: ImportReport): void {
  expect(report.rows.created).toBe(111);
  expect(report.properties.created + report.properties.updated + report.properties.unchanged).toBe(20);
  expect(report.views.created + report.views.updated + report.views.unchanged).toBe(8);
  expect(report.bodies.written).toBe(86);
  expect(report.warnings.filter((w) => w.includes("has no body file in the fixture"))).toHaveLength(25);
}

describe("createImportService", () => {
  it("imports the fixture into a fresh workspace and is idempotent on a re-run", async () => {
    const ws = await seedWorkspace(db);
    const ctx = userCtx({ userId: ws.userId, workspaceId: ws.workspaceId });
    const report = await h.importer.run(ctx, inputOf(ws));
    assertFixtureCounts(report);

    const collectionRef = await h.externalRefs.find(ws.workspaceId, "collection", notionExternalId(fixture.database.id));
    expect(collectionRef).not.toBeNull();
    const collectionId = CollectionId.parse(collectionRef!.targetId);
    const bundle = await h.collections.get(ctx, { collectionId });
    expect(bundle.properties.length).toBe(20);
    expect(bundle.views.length).toBe(8);
    expect(bundle.views.map((v) => v.config.name)).toEqual([
      "Default view",
      "Calendar",
      "Pipeline",
      "Next 7 Days",
      "By Category",
      "Volunteer Queue",
      "Wrap-up",
      "Suggestion Box",
    ]);
    expect(report.unsupported.filter((u) => u.kind === "filter" || u.kind === "view")).toEqual([]);
    const statusProp = bundle.properties.find((p) => p.def.name === "Status");
    if (statusProp?.def.type !== "status") throw new Error("expected Status property");
    expect(statusProp.def.config.options.map((o) => o.name)).toEqual([
      "Proposed",
      "On Hold",
      "Shortlisted",
      "Drafting",
      "Checking",
      "Confirmed",
      "Booked",
      "Done",
    ]);
    const ideaId = statusProp.def.config.options.find((o) => o.name === "Proposed")?.id;
    const parkedId = statusProp.def.config.options.find((o) => o.name === "On Hold")?.id;
    const ideaBank = bundle.views.find((v) => v.config.name === "Suggestion Box");
    expect(ideaBank?.config.filter).toEqual({
      type: "group",
      operator: "or",
      filters: [
        { type: "property", propertyId: statusProp.def.id, operator: "status_is", value: { type: "option", optionId: ideaId } },
        { type: "property", propertyId: statusProp.def.id, operator: "status_is", value: { type: "option", optionId: parkedId } },
      ],
    });
    const engagement = bundle.properties.find((p) => p.def.name === "Turnout %");
    const views = bundle.properties.find((p) => p.def.name === "Invites");
    const engagements = bundle.properties.find((p) => p.def.name === "Attendees");
    expect(engagement?.def.type).toBe("formula");
    expect(views).toBeDefined();
    expect(engagements).toBeDefined();
    if (engagement?.def.type === "formula" && views !== undefined && engagements !== undefined) {
      expect(engagement.def.config.expression).toContain(views.def.id);
      expect(engagement.def.config.expression).toContain(engagements.def.id);
    }
    const firstRows = await h.rows.list(ctx, { collectionId, limit: 1000 });
    expect(firstRows.rows.length).toBe(111);
    expect(await activityCount(ws.workspaceId)).toBeGreaterThan(0);

    const second = await h.importer.run(ctx, inputOf(ws));
    expect(second.rows.created).toBe(0);
    expect(second.rows.skipped).toBe(0);
    const secondRows = await h.rows.list(ctx, { collectionId, limit: 1000 });
    expect(secondRows.rows.map((r) => r.id).sort()).toEqual(firstRows.rows.map((r) => r.id).sort());
    const refs = await h.externalRefs.findAll(ws.workspaceId, "row");
    expect(refs.size).toBe(111);
  }, 120_000);

  it("dry run reports the same counts and writes no activity rows", async () => {
    const ws = await seedWorkspace(db);
    const ctx = userCtx({ userId: ws.userId, workspaceId: ws.workspaceId });
    const before = await activityCount(ws.workspaceId);
    const dry = await h.importer.run(ctx, inputOf(ws, { dryRun: true }));
    expect(dry.dryRun).toBe(true);
    expect(dry.collection.action).toBe("create");
    expect(await activityCount(ws.workspaceId)).toBe(before);

    const real = await h.importer.run(ctx, inputOf(ws));
    expect(real.properties).toEqual(dry.properties);
    expect(real.options).toEqual(dry.options);
    expect(real.views).toEqual(dry.views);
    expect(real.rows).toEqual(dry.rows);
    expect(real.bodies).toEqual(dry.bodies);
    expect(real.files).toEqual(dry.files);
  }, 120_000);

  it("rejects property names that differ only in case before writing anything", async () => {
    const ws = await seedWorkspace(db);
    const ctx = userCtx({ userId: ws.userId, workspaceId: ws.workspaceId });
    const status = fixture.properties.find((p) => p.name === "Status")!;
    const source = { ...fixture, properties: [...fixture.properties, { ...status, name: "STATUS" }] };
    const before = await activityCount(ws.workspaceId);

    await expect(h.importer.run(ctx, { ...inputOf(ws), source })).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
      details: { reason: "DUPLICATE_NAME" },
    });
    expect(await activityCount(ws.workspaceId)).toBe(before);
  });

  it("rejects a plain member and never reuses another workspace's refs", async () => {
    const ws = await seedWorkspace(db);
    const member = await seedMember(db, { workspaceId: ws.workspaceId });
    const memberCtx = userCtx({ userId: member.userId, workspaceId: ws.workspaceId });
    await expect(h.importer.run(memberCtx, inputOf({ ...ws, userId: member.userId }))).rejects.toMatchObject({ code: "FORBIDDEN" });

    const other = await seedWorkspace(db);
    const ownerCtx = userCtx({ userId: ws.userId, workspaceId: ws.workspaceId });
    await h.importer.run(ownerCtx, inputOf(ws));
    const otherCtx = userCtx({ userId: other.userId, workspaceId: other.workspaceId });
    const otherReport = await h.importer.run(otherCtx, inputOf(other));
    expect(otherReport.collection.action).toBe("create");

    const dbId = notionExternalId(fixture.database.id);
    const first = await h.externalRefs.find(ws.workspaceId, "collection", dbId);
    const second = await h.externalRefs.find(other.workspaceId, "collection", dbId);
    expect(first?.targetId).toBeTruthy();
    expect(second?.targetId).toBeTruthy();
    expect(first?.targetId).not.toBe(second?.targetId);
  }, 120_000);

  it("replays a committed row create after a ref upsert crash instead of duplicating it", async () => {
    const ws = await seedWorkspace(db);
    const ctx = userCtx({ userId: ws.userId, workspaceId: ws.workspaceId });
    let thrown = false;
    const wrapped: ExternalRefsPort = {
      find: (workspaceId, targetType, externalId) => h.externalRefs.find(workspaceId, targetType, externalId),
      findAll: (workspaceId, targetType) => h.externalRefs.findAll(workspaceId, targetType),
      upsert: async (workspaceId, ref, now) => {
        if (ref.targetType === "row" && !thrown) {
          thrown = true;
          throw new Error("boom after row create");
        }
        await h.externalRefs.upsert(workspaceId, ref, now);
      },
    };
    const crashing = h.makeImporter({ externalRefs: wrapped });
    await expect(crashing.run(ctx, inputOf(ws))).rejects.toThrow("boom");

    const collectionRef = await h.externalRefs.find(ws.workspaceId, "collection", notionExternalId(fixture.database.id));
    const collectionId = CollectionId.parse(collectionRef!.targetId);
    const partial = await h.rows.list(ctx, { collectionId, limit: 1000 });
    expect(partial.rows.length).toBe(1);
    const firstRowId = partial.rows[0]!.id;

    await h.importer.run(ctx, inputOf(ws));
    const rows = await h.rows.list(ctx, { collectionId, limit: 1000 });
    expect(rows.rows.length).toBe(111);
    expect(rows.rows.some((row) => row.id === firstRowId)).toBe(true);
  }, 120_000);
});

describe("createImportService: the Task List fixture", () => {
  const root = fileURLToPath(new URL("../../../../../scripts/notion-raw/task-list", import.meta.url));

  it("imports the views, description, computed properties and Notion's instants, and re-runs unchanged", async () => {
    const source = await loadFixtureExport({ rootDir: root });
    const ws = await seedWorkspace(db);
    // Later than every instant in the export: a create never takes a time after "now".
    const ctx = { ...userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), now: new Date("2027-01-01T00:00:00.000Z") };
    const input = { ...inputOf(ws), source };

    const report = await h.importer.run(ctx, input);

    expect(report.unsupported).toEqual([]);
    expect(report.warnings).toContain("Notion people are not mapped: Created by and Last edited by show the importing user");
    const ref = await h.externalRefs.find(ws.workspaceId, "collection", notionExternalId(source.database.id));
    const collectionId = CollectionId.parse(ref?.targetId);
    const bundle = await h.collections.get(ctx, { collectionId });
    expect(bundle.collection.description).toBe(source.database.description);
    const idOf = (name: string) => bundle.properties.find((p) => p.def.name === name)?.def.id;
    const [board, list] = bundle.views.map((v) => v.config);
    expect(bundle.views).toHaveLength(2);
    expect(board).toMatchObject({
      name: "Board View",
      type: "board",
      cardPreview: { type: "page_content" },
      colorColumns: true,
      group: { propertyId: idOf("Status"), sort: "manual" },
    });
    expect(list).toMatchObject({ name: "List", type: "list", visible: [idOf("Name"), idOf("Date Created")] });
    const todos = Object.values(source.bodies).flat();
    expect(todos.filter((b) => b.type === "checkListItem")).toHaveLength(5);
    expect(todos.find((b) => b.type === "checkListItem" && b.content?.length === 0)).toBeDefined();
    const { rows } = await h.rows.list(ctx, { collectionId, limit: 100 });
    expect(rows.map((r) => [r.createdAt, r.updatedAt]).sort()).toEqual(
      source.rows.map((r) => [new Date(r.createdTime).toISOString(), new Date(r.lastEditedTime ?? "").toISOString()]).sort(),
    );

    const second = await h.importer.run(ctx, input);

    expect(second.rows).toMatchObject({ created: 0, updated: 0, unchanged: source.rows.length });
    expect(second.properties).toMatchObject({ created: 0, updated: 0 });
    expect(second.views).toMatchObject({ created: 0, updated: 0 });
  }, 120_000);
});
