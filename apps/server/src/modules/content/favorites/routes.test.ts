import {
  ACCOUNT_HEADER,
  DeleteFavoriteResponse,
  FavoriteList,
  FavoriteResponse,
  USER_HEADER,
  type PageId,
  type TeamId,
  type UserId,
} from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp } from "../../../../test/harness/app.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { createFakeAuth } from "../../../../test/harness/fake-auth.ts";
import type { Bus, BusMessage } from "../../../infra/bus/port.ts";
import { ctxPlugin } from "../../../http/ctx.ts";
import { securityPlugin } from "../../../http/security.ts";
import { newId } from "../../../ids.ts";
import { getUsersByIds } from "../../identity/index.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { seedTeam, seedTeamMember, userCtx } from "../../workspaces/test-helpers.ts";
import { createPagesPort } from "../pages/access.ts";
import { createTestPages, seedPagesWorld } from "../pages/test-helpers.ts";
import { favoritesRoutes } from "./routes.ts";
import { createFavoritesService } from "./service.ts";

const APP_ORIGIN = "http://localhost:3000";
const db = getTestDb();
const pagesTest = createTestPages(db);
const auth = createFakeAuth();
const published: BusMessage[] = [];
const bus: Bus = {
  publish: (m) => published.push(m),
  subscribe: () => () => undefined,
  close: async () => undefined,
};

type World = Awaited<ReturnType<typeof seedPagesWorld>>;
let app: FastifyInstance;
let world: World;
let outsiderId: UserId;
let guestId: UserId;
let privateTeamId: TeamId;

const OWNER_COOKIE = "dev-fav-owner";
const MEMBER_COOKIE = "dev-fav-member";
const OUTSIDER_COOKIE = "dev-fav-outsider";
const GUEST_COOKIE = "dev-fav-guest";

function headersFor(userId: UserId, cookie: string, extra: Record<string, string> = {}): Record<string, string> {
  return { cookie: `tn-fake=${cookie}`, [ACCOUNT_HEADER]: "0", [USER_HEADER]: userId, ...extra };
}

const asOwner = (extra?: Record<string, string>) => headersFor(world.ownerId, OWNER_COOKIE, extra);
const asMember = (extra?: Record<string, string>) => headersFor(world.memberId, MEMBER_COOKIE, extra);
const asOutsider = (extra?: Record<string, string>) => headersFor(outsiderId, OUTSIDER_COOKIE, extra);
const asGuest = (extra?: Record<string, string>) => headersFor(guestId, GUEST_COOKIE, extra);
const writeHeaders = (base: (e?: Record<string, string>) => Record<string, string> = asOwner) =>
  base({ origin: APP_ORIGIN, "content-type": "application/json" });
const url = (path: string) => `/api/v1/workspaces/${world.workspaceId}${path}`;

async function createPage(title: string, teamId = world.teamId): Promise<PageId> {
  const page = await pagesTest.service.create(
    userCtx({ userId: world.ownerId, workspaceId: world.workspaceId }),
    { teamId, parentPageId: null, afterId: null, title },
  );
  return page.page.id;
}

beforeAll(async () => {
  world = await seedPagesWorld(db);
  privateTeamId = await seedTeam(db, { workspaceId: world.workspaceId, name: "Private", visibility: "private" });
  await seedTeamMember(db, { workspaceId: world.workspaceId, teamId: privateTeamId, userId: world.ownerId, role: "owner" });

  const outsider = await seedUser(db, { email: `fav-out-${newId()}@example.test`, name: "Outsider" });
  outsiderId = outsider.id;
  const guest = await seedUser(db, { email: `fav-guest-${newId()}@example.test`, name: "Guest" });
  guestId = guest.id;
  await db.pool.query(
    `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member') ON CONFLICT DO NOTHING`,
    [world.workspaceId, guestId],
  );

  const [owner, member] = await getUsersByIds(db, [world.ownerId, world.memberId]);
  if (owner === undefined || member === undefined) throw new Error("seeded users are missing");
  auth.addDevice(OWNER_COOKIE, [owner]);
  auth.addDevice(MEMBER_COOKIE, [member]);
  auth.addDevice(OUTSIDER_COOKIE, [outsider]);
  auth.addDevice(GUEST_COOKIE, [guest]);

  const pagesPort = createPagesPort(db);
  const favorites = createFavoritesService({ db, access: pagesTest.access, pagesPort, bus });
  app = await buildTestApp({
    plugins: [
      {
        plugin: async (a) => {
          await a.register(securityPlugin, { appOrigin: APP_ORIGIN, webMode: "off", nodeEnv: "test", scriptHashes: [], hmr: null });
          await a.register(ctxPlugin, { auth, newId });
          await a.register(favoritesRoutes, { favorites, access: pagesTest.access });
        },
      },
    ],
  });
});

afterAll(async () => {
  if (app !== undefined) await app.close();
  await closeTestDb();
});

describe("addFavorite", () => {
  it("adds a page idempotently, rejects trashed/hidden pages, and emits a ws notice", async () => {
    const pageId = await createPage("Fav One");
    const privId = await createPage("Priv Fav", privateTeamId);
    const trashedId = await createPage("Trashed Fav");
    await pagesTest.service.trash(userCtx({ userId: world.ownerId, workspaceId: world.workspaceId }), { pageId: trashedId });

    published.length = 0;
    const res1 = await app.inject({ method: "PUT", url: url(`/favorites/${pageId}`), headers: writeHeaders(), payload: {} });
    expect(res1.statusCode).toBe(200);
    const body1 = FavoriteResponse.parse(res1.json());
    expect(body1.item.pageId).toBe(pageId);
    expect(body1.item.title).toBe("Fav One");
    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({ kind: "notice", notice: "favorites.changed", recipientUserId: world.ownerId });

    const res2 = await app.inject({ method: "PUT", url: url(`/favorites/${pageId}`), headers: writeHeaders(), payload: {} });
    expect(res2.statusCode).toBe(200);
    expect(published).toHaveLength(1);

    const trashedRes = await app.inject({ method: "PUT", url: url(`/favorites/${trashedId}`), headers: writeHeaders(), payload: {} });
    expect(trashedRes.statusCode).toBe(409);

    const privForMember = await app.inject({ method: "PUT", url: url(`/favorites/${privId}`), headers: writeHeaders(asMember), payload: {} });
    expect(privForMember.statusCode).toBe(404);

    const forOutsider = await app.inject({ method: "PUT", url: url(`/favorites/${pageId}`), headers: writeHeaders(asOutsider), payload: {} });
    expect(forOutsider.statusCode).toBe(404);

    const forGuest = await app.inject({ method: "PUT", url: url(`/favorites/${pageId}`), headers: writeHeaders(asGuest), payload: {} });
    expect(forGuest.statusCode).toBe(200);
  });
});

describe("listFavorites", () => {
  it("lists readable live favorites and filters trashed or newly-inaccessible pages", async () => {
    const p1 = await createPage("List A");
    const p2 = await createPage("List B");
    const priv = await createPage("Priv List", privateTeamId);
    await seedTeamMember(db, { workspaceId: world.workspaceId, teamId: privateTeamId, userId: world.memberId, role: "member" });

    for (const id of [p1, p2, priv]) {
      const r = await app.inject({ method: "PUT", url: url(`/favorites/${id}`), headers: writeHeaders(asMember), payload: {} });
      expect(r.statusCode).toBe(200);
    }

    const before = await app.inject({ method: "GET", url: url("/favorites"), headers: asMember() });
    expect(before.statusCode).toBe(200);
    const idsBefore = FavoriteList.parse(before.json()).items.map((i) => i.pageId);
    expect(idsBefore).toContain(p1);
    expect(idsBefore).toContain(p2);
    expect(idsBefore).toContain(priv);

    // Trash p2 and remove member from privateTeamId: both must disappear from GET /favorites.
    await pagesTest.service.trash(userCtx({ userId: world.ownerId, workspaceId: world.workspaceId }), { pageId: p2 });
    await db.pool.query(`DELETE FROM team_members WHERE team_id = $1 AND user_id = $2`, [privateTeamId, world.memberId]);

    const after = await app.inject({ method: "GET", url: url("/favorites"), headers: asMember() });
    expect(after.statusCode).toBe(200);
    const idsAfter = FavoriteList.parse(after.json()).items.map((i) => i.pageId);
    expect(idsAfter).toContain(p1);
    expect(idsAfter).not.toContain(p2);
    expect(idsAfter).not.toContain(priv);

    // Hard-deleting p2 cascades to favorites.
    await pagesTest.service.deleteForever(userCtx({ userId: world.ownerId, workspaceId: world.workspaceId }), { pageId: p2 });
    const favRow = await db.pool.query(`SELECT 1 FROM favorites WHERE page_id = $1`, [p2]);
    expect(favRow.rowCount).toBe(0);
  });
});

describe("reorderFavorite", () => {
  it("reorders favorites and rejects invalid anchors", async () => {
    const a = await createPage("Reorder A");
    const b = await createPage("Reorder B");
    const c = await createPage("Reorder C");
    for (const id of [a, b, c]) {
      await app.inject({ method: "PUT", url: url(`/favorites/${id}`), headers: writeHeaders(), payload: {} });
    }

    const moveFirst = await app.inject({
      method: "PATCH",
      url: url("/favorites/reorder"),
      headers: writeHeaders(),
      payload: { pageId: c, afterPageId: null },
    });
    expect(moveFirst.statusCode).toBe(200);

    const listRes = await app.inject({ method: "GET", url: url("/favorites"), headers: asOwner() });
    const ordered = FavoriteList.parse(listRes.json()).items.map((i) => i.pageId);
    expect(ordered[0]).toBe(c);

    const moveAfterA = await app.inject({
      method: "PATCH",
      url: url("/favorites/reorder"),
      headers: writeHeaders(),
      payload: { pageId: c, afterPageId: a },
    });
    expect(moveAfterA.statusCode).toBe(200);
    const listRes2 = await app.inject({ method: "GET", url: url("/favorites"), headers: asOwner() });
    const ordered2 = FavoriteList.parse(listRes2.json()).items.map((i) => i.pageId);
    expect(ordered2.indexOf(c)).toBeGreaterThan(ordered2.indexOf(a));

    const selfAnchor = await app.inject({
      method: "PATCH",
      url: url("/favorites/reorder"),
      headers: writeHeaders(),
      payload: { pageId: c, afterPageId: c },
    });
    expect(selfAnchor.statusCode).toBe(400);
  });
});

describe("removeFavorite", () => {
  it("removes a favorite idempotently", async () => {
    const pageId = await createPage("Remove Me");
    await app.inject({ method: "PUT", url: url(`/favorites/${pageId}`), headers: writeHeaders(), payload: {} });

    published.length = 0;
    const del1 = await app.inject({ method: "DELETE", url: url(`/favorites/${pageId}`), headers: writeHeaders(), payload: {} });
    expect(del1.statusCode).toBe(200);
    expect(DeleteFavoriteResponse.parse(del1.json()).pageId).toBe(pageId);
    expect(published).toHaveLength(1);

    const del2 = await app.inject({ method: "DELETE", url: url(`/favorites/${pageId}`), headers: writeHeaders(), payload: {} });
    expect(del2.statusCode).toBe(200);
    expect(published).toHaveLength(1);
  });
});
