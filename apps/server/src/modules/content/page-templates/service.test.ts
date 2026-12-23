import { CollectionId, ListPageTemplatesResponse, PageId, type PageSummary, type UserId } from "@tn/core/contracts";
import { and, count, eq } from "drizzle-orm";
import * as Y from "yjs";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import type { ServiceCtx } from "../../../db/ctx.ts";
import { activity } from "../../../db/tables.ts";
import { newId } from "../../../ids.ts";
import { assertEveryMethodIsOp } from "../../workspaces/index.ts";
import { seedWorkspace, userCtx } from "../../workspaces/test-helpers.ts";
import { yDocToBlocks } from "../docs/blocks/convert.ts";
import { pageDocs } from "../docs/tables.ts";
import { createPagesPort } from "../pages/access.ts";
import { pages } from "../pages/tables.ts";
import { createTestPages, seedPagesWorld } from "../pages/test-helpers.ts";
import { createRowService } from "../rows/service.ts";
import { collectionProperties, collections, views } from "../schema/tables.ts";
import { PAGE_TEMPLATES } from "./catalog/index.ts";
import { queryRowsOf } from "./preview.ts";
import { buildTemplate } from "./build.ts";
import { createPageTemplateService } from "./service.ts";
import type { TemplateSpec } from "./spec.ts";

const db = getTestDb();
type World = Awaited<ReturnType<typeof seedPagesWorld>>;
let world: World;
let pagesTest: ReturnType<typeof createTestPages>;

const serviceWith = (extra: { templates?: readonly TemplateSpec[]; newId?: () => string } = {}) =>
  createPageTemplateService({ write: pagesTest.write, db, access: pagesTest.access, pagesPort: createPagesPort(db), now: () => FIXED_NOW, newId, hooks: pagesTest.hooks, ...extra });

const ctxFor = (userId: UserId = world.ownerId, o: Partial<ServiceCtx> = {}): ServiceCtx => ({ ...userCtx({ userId, workspaceId: world.workspaceId }), now: FIXED_NOW, clientMutationId: newId(), ...o });
const atRoot = (templateId = "project-tracker") => ({ templateId, teamId: world.teamId, parentPageId: null, afterId: null });

/** Row counts of every table a template writes to, in this workspace. */
async function totals(): Promise<number[]> {
  const tables = [pages, pageDocs, collections, collectionProperties, views, activity];
  return Promise.all(tables.map(async (table) => (await db.orm.select({ n: count() }).from(table).where(eq(table.workspaceId, world.workspaceId)))[0]?.n ?? -1));
}

const pageRows = () => db.orm.select().from(pages).where(eq(pages.workspaceId, world.workspaceId));

async function bodyOf(pageId: PageId) {
  const [row] = await db.orm.select({ ydoc: pageDocs.ydoc }).from(pageDocs).where(eq(pageDocs.pageId, pageId));
  const doc = new Y.Doc();
  Y.applyUpdate(doc, row?.ydoc ?? new Uint8Array());
  return yDocToBlocks(doc);
}

beforeAll(async () => {
  await db.orm.select().from(pages).limit(1);
});
beforeEach(async () => {
  world = await seedPagesWorld(db);
  pagesTest = createTestPages(db);
});
afterEach(() => expect(pagesTest.reportedErrors).toEqual([]));
afterAll(closeTestDb);

it("exposes only permission-checked methods", () => {
  expect(() => assertEveryMethodIsOp(serviceWith())).not.toThrow();
});

describe("list", () => {
  it("returns every template with a preview dated in the reader's zone", async () => {
    // FIXED_NOW moved to 23:30 UTC, which is already tomorrow in Tokyo.
    const now = new Date(`${FIXED_NOW.toISOString().slice(0, 10)}T23:30:00.000Z`);
    const todayIn = async (zone: string) => {
      const res = ListPageTemplatesResponse.parse(await serviceWith().list(ctxFor(world.memberId, { now }), { zone }));
      expect(res.templates).toHaveLength(PAGE_TEMPLATES.length);
      const calendar = res.templates.flatMap((t) => t.preview).flatMap((b) => (b.kind === "database" && b.layout.type === "calendar" ? [b.layout.today] : []));
      return calendar[0];
    };
    const [utc, tokyo] = [await todayIn("UTC"), await todayIn("Asia/Tokyo")];
    expect(utc).toBe(now.toISOString().slice(0, 10));
    expect(tokyo).toBe(new Date(now.getTime() + 86_400_000).toISOString().slice(0, 10));
  });

  it("is hidden from people outside the workspace", async () => {
    const other = await seedWorkspace(db);
    await expect(serviceWith().list(ctxFor(other.userId), {})).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("apply", () => {
  it.each(PAGE_TEMPLATES.map((spec) => [spec.id, spec] as const))("creates %s: databases, rows, body and working rollups", async (id, spec) => {
    const service = serviceWith();
    const { page } = await service.apply(ctxFor(), atRoot(id));
    expect(page).toMatchObject({ title: spec.page.title, icon: spec.page.icon, parentType: "team", cover: { kind: "gallery", id: spec.page.cover } });

    const embedded = (await bodyOf(page.id)).flatMap((block) => (block.type === "databaseView" ? [block.props.databaseId] : []));
    expect(embedded).toHaveLength(spec.page.databases?.length ?? 0);
    const owned = await db.orm.select({ id: collections.id, orphanedAt: collections.orphanedAt, parent: pages.parentPageId }).from(collections).innerJoin(pages, eq(pages.id, collections.id)).where(eq(collections.workspaceId, world.workspaceId));
    expect(owned.map((c) => c.id).sort()).toEqual([...embedded].sort());
    expect(owned.every((c) => c.orphanedAt === null && c.parent === page.id)).toBe(true);

    // What the row service computes is what the preview showed.
    const rows = createRowService({ write: pagesTest.write, db, access: pagesTest.access, now: () => FIXED_NOW, newId });
    const built = buildTemplate(spec.page, { newId, today: FIXED_NOW.toISOString().slice(0, 10) });
    const shown = new Map(built.databases.flatMap((d) => queryRowsOf(d, built.databases).map((row, i) => [`${d.rows.length}:${d.rows[i]?.title}`, Object.values(row.computed ?? {})] as const)));
    for (const { id: databaseId } of owned) {
      const listed = await rows.list(ctxFor(), { collectionId: CollectionId.parse(databaseId), limit: 100 });
      for (const row of listed.rows) expect(Object.values(row.rollups ?? {})).toEqual(shown.get(`${listed.rows.length}:${row.title}`));
    }
  });

  it("writes one activity row and one event that names the icon and children, and queues no relation jobs", async () => {
    const ctx = ctxFor();
    const { page } = await serviceWith().apply(ctx, atRoot());
    const rows = await db.orm.select().from(activity).where(and(eq(activity.workspaceId, world.workspaceId), eq(activity.clientMutationId, ctx.clientMutationId)));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ verb: "page.created", targetId: page.id, diff: { v: 1, templateId: "project-tracker", templateVersion: 1 }, event: { icon: page.icon, hasChildren: true } });
    expect(pagesTest.messages).toHaveLength(1);
    expect(new Set(pagesTest.jobNames)).toEqual(new Set(["derive-blocks", "derive-row-search"]));
  });

  it("dates the sample rows from today in the user's zone", async () => {
    const now = new Date(`${FIXED_NOW.toISOString().slice(0, 10)}T23:30:00.000Z`);
    await serviceWith().apply(ctxFor(world.ownerId, { now }), { ...atRoot("habit-tracker"), zone: "Asia/Tokyo" });
    const today = (await pageRows()).find((row) => row.title === "Off to a good start");
    expect(JSON.stringify(today?.properties)).toContain(new Date(now.getTime() + 86_400_000).toISOString().slice(0, 10));
  });

  it("replays a retry, and refuses the same mutation id for another template", async () => {
    const service = serviceWith();
    const ctx = ctxFor();
    const first = await service.apply(ctx, atRoot());
    const before = await totals();
    expect((await service.apply(ctx, atRoot())).page.id).toBe(first.page.id);
    expect(await totals()).toEqual(before);
    await expect(service.apply(ctx, atRoot("notes-hub"))).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    expect((await service.apply(ctxFor(), atRoot())).page.id).not.toBe(first.page.id);
  });

  it("leaves nothing behind when it fails part way", async () => {
    const before = await totals();
    // The jobs are queued after every insert, inside the same transaction.
    const failing = { ...pagesTest.write, jobs: { ...pagesTest.write.jobs, enqueue: async () => Promise.reject(new Error("queue down")) } };
    const service = createPageTemplateService({ write: failing, db, access: pagesTest.access, pagesPort: createPagesPort(db), now: () => FIXED_NOW, newId, hooks: pagesTest.hooks });
    await expect(service.apply(ctxFor(), atRoot())).rejects.toThrow("queue down");
    expect(await totals()).toEqual(before);
    expect(pagesTest.messages).toEqual([]);
  });

  it("goes to Trash and comes back as one", async () => {
    const { page } = await serviceWith().apply(ctxFor(), atRoot("notes-hub"));
    const all = await pageRows();
    const { trashedIds } = await pagesTest.service.trash(ctxFor(), { pageId: page.id });
    expect(trashedIds).toHaveLength(all.length);
    expect((await pageRows()).filter((row) => row.trashedAt === null)).toEqual([]);
    await pagesTest.service.restore(ctxFor(), { pageId: page.id });
    expect((await pageRows()).filter((row) => row.trashedAt !== null)).toEqual([]);
  });
});

describe("destination", () => {
  const create = async (title: string, parentPageId: PageId | null = null): Promise<PageSummary> =>
    (await pagesTest.service.create(ctxFor(), { teamId: world.teamId, parentPageId, afterId: null, title })).page;

  it("lands under a parent, right after a sibling", async () => {
    const parent = await create("Parent");
    const last = await create("Last", parent.id);
    const first = await create("First", parent.id);
    const { page } = await serviceWith().apply(ctxFor(), { ...atRoot(), parentPageId: parent.id, afterId: first.id });
    expect(page.parentPageId).toBe(parent.id);
    expect(first.position < page.position && page.position < last.position).toBe(true);
  });

  it("refuses a trashed parent and a database", async () => {
    const parent = await create("Gone");
    await pagesTest.service.trash(ctxFor(), { pageId: parent.id });
    await expect(serviceWith().apply(ctxFor(), { ...atRoot(), parentPageId: parent.id })).rejects.toMatchObject({ code: "INVALID_PARENT" });
    await serviceWith().apply(ctxFor(), atRoot());
    const [database] = await db.orm.select({ id: collections.id }).from(collections).where(eq(collections.workspaceId, world.workspaceId));
    await expect(serviceWith().apply(ctxFor(), { ...atRoot(), parentPageId: PageId.parse(database?.id) })).rejects.toMatchObject({ code: "INVALID_PARENT" });
  });

  it("denies who may not create there", async () => {
    const service = serviceWith();
    const elsewhere = await seedWorkspace(db);
    const before = await totals();
    await expect(service.apply(ctxFor(elsewhere.userId), atRoot())).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(service.apply(ctxFor(world.memberId), { ...atRoot(), teamId: world.privateTeamId })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(service.apply(ctxFor(), { ...atRoot(), teamId: elsewhere.teamId })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const agent = ctxFor(world.ownerId, { actor: { kind: "agent", userId: world.ownerId, clientId: "c1", scope: "read" } });
    await expect(service.apply(agent, atRoot())).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(service.apply(ctxFor(), atRoot("no-such-template"))).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await totals()).toEqual(before);
  });
});
