import { ACCOUNT_HEADER, PageActivity, PageId, USER_HEADER, type UserId } from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp } from "../../../../../test/harness/app.ts";
import { FIXED_NOW } from "../../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../../test/harness/db.ts";
import { createFakeAuth } from "../../../../../test/harness/fake-auth.ts";
import { expectRoutesDocumented } from "../../../../../test/harness/openapi.ts";
import { seedCollection } from "../../../../../test/harness/seed-database.ts";
import { scoped } from "../../../../db/scoped.ts";
import { runInTx } from "../../../../db/tx.ts";
import { systemCtx, type ServiceCtx } from "../../../../db/ctx.ts";
import { ctxPlugin } from "../../../../http/ctx.ts";
import { securityPlugin } from "../../../../http/security.ts";
import { newId } from "../../../../ids.ts";
import { getUsersByIds } from "../../../identity/index.ts";
import { assertEveryMethodIsOp, createWorkspaceAccess } from "../../../workspaces/index.ts";
import { userCtx } from "../../../workspaces/test-helpers.ts";
import { createOpSupport } from "../op-support.ts";
import { createPagesPort } from "../access.ts";
import { createTestPages, seedPagesWorld } from "../test-helpers.ts";
import { createRowService } from "../../rows/service.ts";
import { createCollectionService } from "../../collections/service.ts";
import { createPageActivityService } from "./service.ts";
import { pageActivityRoutes } from "./routes.ts";

const QUOTE = "<img src=x onerror=alert(1)>";
const APP_ORIGIN = "http://localhost:3000";
const db = getTestDb();
const pagesTest = createTestPages(db);
const auth = createFakeAuth();
const access = createWorkspaceAccess({ orm: db.orm });
const rows = createRowService({ write: pagesTest.write, db, access, now: () => FIXED_NOW, newId });

const lookups: UserId[][] = [];
const commentIdsByPage = new Map<PageId, string[]>();
const recordingUsers = async (database: typeof db, ids: UserId[]) => {
  lookups.push(ids);
  return getUsersByIds(database, ids);
};
const activitySvc = createPageActivityService({
  db,
  pages: createOpSupport({
    write: pagesTest.write,
    db,
    access,
    pagesPort: createPagesPort(db),
    now: () => FIXED_NOW,
    newId,
    hooks: pagesTest.hooks,
  }),
  getUsersByIds: recordingUsers,
  clientNames: async (ids) => new Map(ids.filter((id) => id === "cuj-client").map((id) => [id, id])),
  pageCommentIds: async (_workspaceId, pageId) => commentIdsByPage.get(pageId) ?? [],
  commentQuotes: async (_ctx, _pageId, ids) => new Map(ids.map((id) => [id, QUOTE])),
});

type World = Awaited<ReturnType<typeof seedPagesWorld>>;
let app: FastifyInstance;
let world: World;
let ownerName: string;
const OWNER_COOKIE = "dev-activity-owner";
const MEMBER_COOKIE = "dev-activity-member";

function headersFor(userId: UserId, cookie: string): Record<string, string> {
  return { cookie: `tn-fake=${cookie}`, [ACCOUNT_HEADER]: "0", [USER_HEADER]: userId };
}
const asOwner = () => headersFor(world.ownerId, OWNER_COOKIE);
const asMember = () => headersFor(world.memberId, MEMBER_COOKIE);
const url = (path: string) => `/api/v1/workspaces/${world.workspaceId}${path}`;
const ownerCtx = (): ServiceCtx => userCtx({ userId: world.ownerId, workspaceId: world.workspaceId });
const agentCtx = (): ServiceCtx => ({
  ...ownerCtx(),
  actor: { kind: "agent", userId: world.ownerId, clientId: "cuj-client", scope: "read_write" },
});

async function createPage(title: string, teamId = world.teamId): Promise<PageId> {
  const { page } = await pagesTest.service.create(ownerCtx(), { teamId, parentPageId: null, afterId: null, title });
  return page.id;
}

async function listActivity(pageId: PageId, query = ""): Promise<{ statusCode: number; body: unknown }> {
  const res = await app.inject({ method: "GET", url: url(`/pages/${pageId}/activity${query}`), headers: asOwner() });
  return { statusCode: res.statusCode, body: res.json() };
}

beforeAll(async () => {
  world = await seedPagesWorld(db);
  const [owner, member] = await getUsersByIds(db, [world.ownerId, world.memberId]);
  if (owner === undefined || member === undefined) throw new Error("seeded users are missing");
  ownerName = owner.name;
  auth.addDevice(OWNER_COOKIE, [owner]);
  auth.addDevice(MEMBER_COOKIE, [member]);
  app = await buildTestApp({
    plugins: [
      {
        plugin: async (a) => {
          await a.register(securityPlugin, { appOrigin: APP_ORIGIN, webMode: "off", nodeEnv: "test", scriptHashes: [], hmr: null });
          await a.register(ctxPlugin, { auth, newId });
          await a.register(pageActivityRoutes, { activity: activitySvc, access });
        },
      },
    ],
  });
});

afterAll(async () => {
  await app.close();
  await closeTestDb();
});

describe("listPageActivity", () => {
  it("names an agent-written page entry with the connected client", async () => {
    const { page } = await pagesTest.service.create(agentCtx(), {
      teamId: world.teamId,
      parentPageId: null,
      afterId: null,
      title: "Agent page",
    });
    const res = await listActivity(page.id);
    expect(res.statusCode).toBe(200);
    const body = PageActivity.parse(res.body);
    expect(body.items[0]?.actor).toEqual({
      kind: "agent",
      userId: world.ownerId,
      name: ownerName,
      clientName: "cuj-client",
    });
  });

  it("shows a row written through the row service on the row page's activity", async () => {
    const collection = await runInTx(db.pool, (tx) =>
      seedCollection(scoped(tx, world.workspaceId), { teamId: world.teamId, createdBy: world.ownerId }),
    );
    const created = await rows.create(ownerCtx(), {
      collectionId: collection.collection,
      props: { [collection.titleId]: [{ text: "Row one" }] },
    });
    const res = await listActivity(PageId.parse(created.row.id));
    expect(res.statusCode).toBe(200);
    const body = PageActivity.parse(res.body);
    expect(body.items.map((item) => item.verb)).toContain("row.create");
    expect(body.items.find((item) => item.verb === "row.create")?.actor.kind).toBe("user");

    await rows.patch(ownerCtx(), {
      rowId: created.row.id,
      props: { [collection.titleId]: [{ text: "Row updated" }] },
    });
    const afterRowPatch = PageActivity.parse((await listActivity(PageId.parse(created.row.id))).body);
    const rowUpdateItem = afterRowPatch.items.find((item) => item.verb === "row.update");
    expect(rowUpdateItem?.changed).toEqual(["Name"]);
  });

  it("answers a database template's activity with an empty list, not 404", async () => {
    const collections = createCollectionService({
      write: pagesTest.write,
      db,
      access,
      now: () => FIXED_NOW,
      newId,
      pagesPort: createPagesPort(db),
      inlineDbUnclaimedSeconds: 3_600,
      hooks: { emitPagesAccessChanged: async () => undefined },
    });
    const bundle = await collections.create(ownerCtx(), { parent: { type: "team", teamId: world.teamId }, inline: false, title: "Tasks" });
    const template = await collections.createTemplate(ownerCtx(), { collectionId: bundle.collection.id, title: "New Task" });
    const res = await listActivity(template.id);
    expect(res.statusCode).toBe(200);
    expect(PageActivity.parse(res.body).items).toEqual([]);
  });

  it("maps a system-actor entry without any user lookup for the 'system' id", async () => {
    const pageId = await createPage("System page");
    lookups.length = 0;
    await pagesTest.service.trash(systemCtx({ workspaceId: world.workspaceId, requestId: "sys", now: FIXED_NOW, newId }), {
      pageId,
    });
    const res = await listActivity(pageId);
    const body = PageActivity.parse(res.body);
    expect(body.items[0]?.actor).toEqual({ kind: "system", userId: null, name: null, clientName: null });
    expect(lookups.flat()).not.toContain("system");
  });

  it("lists the page's comments with their quote and leaves out anchor heals and reorders", async () => {
    const pageId = await createPage("Commented page");
    const otherPageId = await createPage("Other commented page");
    commentIdsByPage.set(pageId, ["c-1"]);
    commentIdsByPage.set(otherPageId, ["c-2"]);
    const insert = (seq: number, verb: string, [targetType, targetId, onPage]: [string, string, PageId]) =>
      db.pool.query(
        `INSERT INTO activity (id, seq, workspace_id, actor_id, actor_kind, client_mutation_id, verb, target_type, target_id, event, request_id)
         VALUES ($1, $2, $3, $4, 'user', $1, $5, $6, $7, $8, 'r')`,
        [newId(), seq, world.workspaceId, world.ownerId, verb, targetType, targetId, JSON.stringify({ v: 1, event: "x", pageId: onPage })],
      );
    await insert(1_000_001, "comment.created", ["comment", "c-1", pageId]);
    await insert(1_000_002, "thread.anchors_healed", ["page", pageId, pageId]);
    await insert(1_000_003, "comment.created", ["comment", "c-2", otherPageId]);
    await insert(1_000_004, "row.move", ["row", pageId, pageId]);
    const body = PageActivity.parse((await listActivity(pageId)).body);
    expect(body.items.map((item) => item.verb)).toEqual(["comment.created", "page.created"]);
    expect(body.items[0]?.quote).toBe(QUOTE);
  });

  it("answers 404 for a page in a private team the caller is not in", async () => {
    const secret = await pagesTest.service.create(ownerCtx(), {
      teamId: world.privateTeamId,
      parentPageId: null,
      afterId: null,
      title: "Secret",
    });
    const res = await app.inject({
      method: "GET",
      url: url(`/pages/${secret.page.id}/activity`),
      headers: asMember(),
    });
    expect(res.statusCode).toBe(404);
  });

  it("rejects a limit above 100 with 400", async () => {
    const pageId = await createPage("Limit page");
    const res = await listActivity(pageId, "?limit=101");
    expect(res.statusCode).toBe(400);
  });

  it("pages with nextBefore and before", async () => {
    const pageId = await createPage("Paged page");
    await pagesTest.service.patch(ownerCtx(), { pageId, title: "Paged 2" });
    await pagesTest.service.patch(ownerCtx(), { pageId, title: "Paged 3" });
    const first = PageActivity.parse((await listActivity(pageId, "?limit=2")).body);
    expect(first.items).toHaveLength(2);
    expect(first.nextBefore).toBe(first.items[1]?.seq);
    const second = PageActivity.parse(
      (await listActivity(pageId, `?limit=2&before=${first.nextBefore ?? -1}`)).body,
    );
    expect(second.items).toHaveLength(1);
    expect(second.items[0]?.seq ?? Number.NaN).toBeLessThan(first.nextBefore ?? 0);
    expect(second.nextBefore).toBeNull();
  });

  it("is documented: summary, example and the op-only service", async () => {
    expectRoutesDocumented(app, "/api/v1/workspaces");
    const { paths } = app.swagger() as { paths: Record<string, Record<string, { summary?: string; responses?: unknown }>> };
    const op = paths[`/api/v1/workspaces/{workspaceId}/pages/{pageId}/activity`]?.get;
    expect(op?.summary).toBe("List a page's activity");
    expect(JSON.stringify(op?.responses)).toContain("example");
    expect(() => assertEveryMethodIsOp(activitySvc)).not.toThrow();
  });
});
