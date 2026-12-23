import {
  ACCOUNT_HEADER,
  CollectionId,
  DOC_FRAGMENT,
  DuplicatePageResponse,
  MUTATION_HEADER,
  PageId,
  PageResponse,
  PageTree,
  PropertyId,
  USER_HEADER,
  ViewConfig,
  ViewId,
  type TeamId,
  type UserId,
} from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import * as Y from "yjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp } from "../../../../test/harness/app.ts";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { createFakeAuth } from "../../../../test/harness/fake-auth.ts";
import { seedCollection, seedRows } from "../../../../test/harness/seed-database.ts";
import { scopedRead } from "../../../db/scoped.ts";
import { activity } from "../../../db/tables.ts";
import { ctxPlugin } from "../../../http/ctx.ts";
import { securityPlugin } from "../../../http/security.ts";
import { newId } from "../../../ids.ts";
import { getUsersByIds } from "../../identity/index.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { seedTeam, seedTeamMember, userCtx } from "../../workspaces/test-helpers.ts";
import { blocksToYDoc } from "../docs/blocks/convert.ts";
import { pageDocs } from "../docs/tables.ts";
import { views } from "../schema/tables.ts";
import { remapViewConfigProperties } from "./duplicate-doc.ts";
import { DUPLICATE_MAX_PAGES } from "./duplicate.ts";
import { pagesRoutes } from "./routes.ts";
import { pages } from "./tables.ts";
import { createTestPages, seedPagesWorld } from "./test-helpers.ts";

const APP_ORIGIN = "http://localhost:3000";
const db = getTestDb();
const pagesTest = createTestPages(db);
const auth = createFakeAuth();

type World = Awaited<ReturnType<typeof seedPagesWorld>>;
let app: FastifyInstance;
let world: World;
let outsiderId: UserId;
let privateTeamId: TeamId;

const OWNER_COOKIE = "dev-dup-owner";
const MEMBER_COOKIE = "dev-dup-member";
const OUTSIDER_COOKIE = "dev-dup-outsider";

function headersFor(userId: UserId, cookie: string, extra: Record<string, string> = {}): Record<string, string> {
  return { cookie: `tn-fake=${cookie}`, [ACCOUNT_HEADER]: "0", [USER_HEADER]: userId, ...extra };
}

const asOwner = (extra?: Record<string, string>) => headersFor(world.ownerId, OWNER_COOKIE, extra);
const asMember = (extra?: Record<string, string>) => headersFor(world.memberId, MEMBER_COOKIE, extra);
const asOutsider = (extra?: Record<string, string>) => headersFor(outsiderId, OUTSIDER_COOKIE, extra);
const writeHeaders = (extra: Record<string, string> = {}) =>
  asOwner({ origin: APP_ORIGIN, "content-type": "application/json", ...extra });
const url = (path: string) => `/api/v1/workspaces/${world.workspaceId}${path}`;

async function createPage(parentPageId: PageId | null = null, title = "P", teamId = world.teamId): Promise<PageId> {
  const res = await app.inject({
    method: "POST",
    url: url("/pages"),
    headers: writeHeaders(),
    payload: { teamId, parentPageId, afterId: null, title },
  });
  expect(res.statusCode).toBe(201);
  return PageResponse.parse(res.json()).page.id;
}

beforeAll(async () => {
  world = await seedPagesWorld(db);
  privateTeamId = await seedTeam(db, { workspaceId: world.workspaceId, name: "PrivDup", visibility: "private" });
  await seedTeamMember(db, { workspaceId: world.workspaceId, teamId: privateTeamId, userId: world.ownerId, role: "owner" });
  const outsider = await seedUser(db, { email: `dup-out-${newId()}@example.test`, name: "Outsider" });
  outsiderId = outsider.id;
  const [owner, member] = await getUsersByIds(db, [world.ownerId, world.memberId]);
  if (owner === undefined || member === undefined) throw new Error("seeded users are missing");
  auth.addDevice(OWNER_COOKIE, [owner]);
  auth.addDevice(MEMBER_COOKIE, [member]);
  auth.addDevice(OUTSIDER_COOKIE, [outsider]);

  app = await buildTestApp({
    plugins: [
      {
        plugin: async (a) => {
          await a.register(securityPlugin, { appOrigin: APP_ORIGIN, webMode: "off", nodeEnv: "test", scriptHashes: [], hmr: null });
          await a.register(ctxPlugin, { auth, newId });
          await a.register(pagesRoutes, { pages: pagesTest.service, access: pagesTest.access });
        },
      },
    ],
  });
});

afterAll(async () => {
  if (app !== undefined) await app.close();
  await closeTestDb();
});

describe("duplicatePage", () => {
  it("duplicates a page right after the original, copies body + icon + subtree, and replays idempotently", async () => {
    const p1 = await createPage(null, "First");
    const p2 = await createPage(null, "Second");
    const childA = await createPage(p1, "Child A");
    const childB = await createPage(p1, "Child B");
    expect(p2).toBeDefined();

    await app.inject({
      method: "PATCH",
      url: url(`/pages/${p1}`),
      headers: writeHeaders(),
      payload: { icon: "📝" },
    });

    const ydoc = blocksToYDoc([
      { id: "b1", type: "paragraph", props: {}, content: [{ type: "text", text: "Hello copy", styles: {} }], children: [] },
    ]);
    await db.orm.update(pageDocs).set({ ydoc: Buffer.from(Y.encodeStateAsUpdate(ydoc)) }).where(eq(pageDocs.pageId, p1));

    const mutId = newId();
    const res = await app.inject({
      method: "POST",
      url: url(`/pages/${p1}/duplicate`),
      headers: writeHeaders({ [MUTATION_HEADER]: mutId }),
      payload: { includeChildren: true },
    });
    expect(res.statusCode).toBe(201);
    const dup = DuplicatePageResponse.parse(res.json());
    expect(dup.page.title).toBe("First (copy)");
    expect(dup.page.icon).toBe("📝");
    const [stored] = await db.orm.select({ event: activity.event }).from(activity).where(eq(activity.targetId, dup.page.id));
    expect(stored?.event).toMatchObject({ event: "page.created", icon: "📝", hasChildren: true });
    expect(dup.copiedIds).toHaveLength(3);
    expect(dup.copiedIds).not.toContain(p1);
    expect(dup.copiedIds).not.toContain(childA);
    expect(dup.copiedIds).not.toContain(childB);

    // Sibling order: First, First (copy), Second (since p2 was created before p1 via afterId: null -> p2 is first, p1 is second? No, afterId: null inserts at front: p2 then p1, so p1 is before or after p2; verify position is right after p1).
    const treeRes = await app.inject({ method: "GET", url: url("/pages/tree"), headers: asOwner() });
    const tree = PageTree.parse(treeRes.json());
    const roots = tree.pages.filter((p) => p.parentType === "team" && p.teamId === world.teamId).map((p) => p.id);
    expect(roots.indexOf(dup.page.id)).toBe(roots.indexOf(p1) + 1);

    const children = tree.pages.filter((p) => p.parentPageId === dup.page.id).map((p) => p.title);
    expect(children).toEqual(["Child B", "Child A"]);

    const [copiedDoc] = await db.orm.select({ ydoc: pageDocs.ydoc }).from(pageDocs).where(eq(pageDocs.pageId, dup.page.id));
    expect(copiedDoc).toBeDefined();
    const loaded = new Y.Doc();
    Y.applyUpdate(loaded, copiedDoc!.ydoc);
    expect(loaded.getXmlFragment(DOC_FRAGMENT).length).toBeGreaterThan(0);

    // Idempotent replay returns exact same response.
    const replay = await app.inject({
      method: "POST",
      url: url(`/pages/${p1}/duplicate`),
      headers: writeHeaders({ [MUTATION_HEADER]: mutId }),
      payload: { includeChildren: true },
    });
    expect(replay.statusCode).toBe(201);
    expect(DuplicatePageResponse.parse(replay.json())).toEqual(dup);

    // includeChildren: false skips children.
    const shallow = await app.inject({
      method: "POST",
      url: url(`/pages/${p1}/duplicate`),
      headers: writeHeaders(),
      payload: { includeChildren: false },
    });
    expect(shallow.statusCode).toBe(201);
    const leaf = DuplicatePageResponse.parse(shallow.json());
    expect(leaf.copiedIds).toHaveLength(1);
    const [leafStored] = await db.orm.select({ event: activity.event }).from(activity).where(eq(activity.targetId, leaf.page.id));
    expect(leafStored?.event).toMatchObject({ event: "page.created" });
    expect(leafStored?.event).not.toHaveProperty("hasChildren");
  });

  it("duplicates inline databases with rows and linked views", async () => {
    const hostId = await createPage(null, "Host Page");
    const s = scopedRead(db.orm, world.workspaceId);
    const inline = await seedCollection(s, {
      teamId: world.teamId,
      parentPageId: hostId,
      inline: true,
      title: "Inline Tasks",
      createdBy: world.ownerId,
    });
    await seedRows(s, inline.collection, 2);

    const fullDb = await seedCollection(s, {
      teamId: world.teamId,
      inline: false,
      title: "Shared DB",
      createdBy: world.ownerId,
    });
    const linkedViewId = ViewId.parse(newId());
    await db.orm.insert(views).values({
      workspaceId: world.workspaceId,
      id: linkedViewId,
      collectionId: fullDb.collection,
      hostPageId: hostId,
      config: ViewConfig.parse({
        v: 1,
        id: linkedViewId,
        name: "Linked Table",
        type: "table",
        visible: [fullDb.titleId],
        widths: {},
        sorts: [],
        quickFilters: [],
      }),
      position: "a0",
      createdBy: world.ownerId,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });

    const ydoc = blocksToYDoc([
      { id: "dbv-inline", type: "databaseView", props: { databaseId: inline.collection, viewId: inline.viewId }, children: [] },
      { id: "dbv-linked", type: "databaseView", props: { databaseId: fullDb.collection, viewId: linkedViewId }, children: [] },
    ]);
    await db.orm.update(pageDocs).set({ ydoc: Buffer.from(Y.encodeStateAsUpdate(ydoc)) }).where(eq(pageDocs.pageId, hostId));

    const res = await app.inject({
      method: "POST",
      url: url(`/pages/${hostId}/duplicate`),
      headers: writeHeaders(),
      payload: {},
    });
    expect(res.statusCode).toBe(201);
    const dup = DuplicatePageResponse.parse(res.json());
    expect(dup.page.title).toBe("Host Page (copy)");

    // Inline DB was duplicated with its 2 rows under dup.page.id.
    const dupInlinePages = await db.orm.select().from(pages).where(eq(pages.parentPageId, dup.page.id));
    expect(dupInlinePages).toHaveLength(1);
    const newInlineColId = CollectionId.parse(dupInlinePages[0]!.id);
    expect(newInlineColId).not.toBe(inline.collection);
    const newInlineRows = await db.orm.select().from(pages).where(eq(pages.collectionId, newInlineColId));
    expect(newInlineRows).toHaveLength(2);

    // Linked view was duplicated onto dup.page.id pointing to the SAME fullDb.collection.
    const dupLinkedViews = await db.orm.select().from(views).where(eq(views.hostPageId, dup.page.id));
    expect(dupLinkedViews).toHaveLength(1);
    expect(dupLinkedViews[0]!.collectionId).toBe(fullDb.collection);
    expect(dupLinkedViews[0]!.id).not.toBe(linkedViewId);

    // Yjs doc pointers were rewritten to the new inline collection & new linked view.
    const [copiedDoc] = await db.orm.select({ ydoc: pageDocs.ydoc }).from(pageDocs).where(eq(pageDocs.pageId, dup.page.id));
    const loaded = new Y.Doc();
    Y.applyUpdate(loaded, copiedDoc!.ydoc);
    const xmlStr = loaded.getXmlFragment(DOC_FRAGMENT).toJSON();
    expect(xmlStr).toContain(newInlineColId);
    expect(xmlStr).toContain(dupLinkedViews[0]!.id);
    expect(xmlStr).not.toContain(inline.collection);
    expect(xmlStr).not.toContain(linkedViewId);
  });

  it("duplicates a database row into the same collection at the next position", async () => {
    const s = scopedRead(db.orm, world.workspaceId);
    const col = await seedCollection(s, {
      teamId: world.teamId,
      inline: false,
      title: "Rows DB",
      createdBy: world.ownerId,
    });
    const [row1, row2] = await seedRows(s, col.collection, [
      { [col.titleId]: [{ text: "Task A" }] },
      { [col.titleId]: [{ text: "Task B" }] },
    ]);
    expect(row2).toBeDefined();

    const res = await app.inject({
      method: "POST",
      url: url(`/pages/${row1}/duplicate`),
      headers: writeHeaders(),
      payload: {},
    });
    expect(res.statusCode).toBe(201);
    const dup = DuplicatePageResponse.parse(res.json());
    expect(dup.page.parentType).toBe("collection");
    expect(dup.page.collectionId).toBe(col.collection);
    expect(dup.page.title).toBe("Task A (copy)");

    const allRows = await db.orm.select().from(pages).where(eq(pages.collectionId, col.collection));
    const sorted = allRows.sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0));
    expect(sorted.map((r) => r.id)).toEqual([row1, dup.page.id, row2]);
  });

  it("rejects trashed sources (409), non-members/private teams (404), and oversized subtrees (400 SUBTREE_TOO_LARGE)", async () => {
    const trashed = await createPage(null, "Trashed");
    await pagesTest.service.trash(userCtx({ userId: world.ownerId, workspaceId: world.workspaceId }), { pageId: trashed });
    const trashedRes = await app.inject({
      method: "POST",
      url: url(`/pages/${trashed}/duplicate`),
      headers: writeHeaders(),
      payload: {},
    });
    expect(trashedRes.statusCode).toBe(409);

    const priv = await createPage(null, "Private", privateTeamId);
    const privMemberRes = await app.inject({
      method: "POST",
      url: url(`/pages/${priv}/duplicate`),
      headers: asMember({ origin: APP_ORIGIN, "content-type": "application/json" }),
      payload: {},
    });
    expect(privMemberRes.statusCode).toBe(404);

    const outsiderRes = await app.inject({
      method: "POST",
      url: url(`/pages/${priv}/duplicate`),
      headers: asOutsider({ origin: APP_ORIGIN, "content-type": "application/json" }),
      payload: {},
    });
    expect(outsiderRes.statusCode).toBe(404);

    // Seed DUPLICATE_MAX_PAGES children under one parent -> duplicating parent exceeds cap.
    const bigRoot = await createPage(null, "BigRoot");
    const bulkValues = Array.from({ length: DUPLICATE_MAX_PAGES }, (_, i) => ({
      id: PageId.parse(newId()),
      workspaceId: world.workspaceId,
      teamId: world.teamId,
      parentType: "page" as const,
      parentPageId: bigRoot,
      title: `Child ${i}`,
      position: `a${String(i).padStart(4, "0")}`,
      createdBy: world.ownerId,
      updatedBy: world.ownerId,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    }));
    await db.orm.insert(pages).values(bulkValues);

    const capRes = await app.inject({
      method: "POST",
      url: url(`/pages/${bigRoot}/duplicate`),
      headers: writeHeaders(),
      payload: { includeChildren: true },
    });
    expect(capRes.statusCode).toBe(400);
    expect(capRes.json()).toMatchObject({ error: { code: "SUBTREE_TOO_LARGE" } });
    // Seeds DUPLICATE_MAX_PAGES rows: ~1.5s alone, over the 5s default on a loaded gate machine.
  }, 30_000);
});

describe("remapViewConfigProperties", () => {
  it("remaps the property a board card preview points at", () => {
    const [source, copy] = [PropertyId.parse(newId()), PropertyId.parse(newId())];
    const config = {
      v: 1,
      id: ViewId.parse(newId()),
      name: "Board",
      type: "board",
      visible: [],
      widths: {},
      sorts: [],
      quickFilters: [],
      cardPreview: { type: "property", propertyId: source },
    };

    const remapped = remapViewConfigProperties(config, ViewId.parse(newId()), new Map([[source, copy]]));

    expect(remapped.cardPreview).toEqual({ type: "property", propertyId: copy });
  });
});
