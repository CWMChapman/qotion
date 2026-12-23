import {
  ACCOUNT_HEADER,
  ApiError,
  DeletePageResponse,
  IF_MATCH_HEADER,
  MUTATION_HEADER,
  MovePageResponse,
  PageDetail,
  PageResponse,
  PageTree,
  RestorePageResponse,
  TrashList,
  TrashPageResponse,
  USER_HEADER,
  type PageId,
  type UserId,
} from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp } from "../../../../test/harness/app.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { createFakeAuth } from "../../../../test/harness/fake-auth.ts";
import { expectRoutesDocumented } from "../../../../test/harness/openapi.ts";
import { ctxPlugin } from "../../../http/ctx.ts";
import { securityPlugin } from "../../../http/security.ts";
import { newId } from "../../../ids.ts";
import { getUsersByIds } from "../../identity/index.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { pagesRoutes } from "./routes.ts";
import { createTestPages, seedPagesWorld } from "./test-helpers.ts";

const APP_ORIGIN = "http://localhost:3000";
const db = getTestDb();
const pagesTest = createTestPages(db);
const auth = createFakeAuth();

type World = Awaited<ReturnType<typeof seedPagesWorld>>;
let app: FastifyInstance;
let world: World;
let outsiderId: UserId;

const OWNER_COOKIE = "dev-pages-owner";
const MEMBER_COOKIE = "dev-pages-member";
const OUTSIDER_COOKIE = "dev-pages-outsider";

function headersFor(userId: UserId, cookie: string, extra: Record<string, string> = {}): Record<string, string> {
  return { cookie: `tn-fake=${cookie}`, [ACCOUNT_HEADER]: "0", [USER_HEADER]: userId, ...extra };
}

const asOwner = (extra?: Record<string, string>) => headersFor(world.ownerId, OWNER_COOKIE, extra);
const asMember = (extra?: Record<string, string>) => headersFor(world.memberId, MEMBER_COOKIE, extra);
const writeHeaders = (extra: Record<string, string> = {}) => asOwner({ origin: APP_ORIGIN, "content-type": "application/json", ...extra });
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
  const outsider = await seedUser(db, { email: `outsider-${newId().slice(-12)}@example.test`, name: "Outsider" });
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
  await app.close();
  await closeTestDb();
});

describe("getPageTree", () => {
  it("returns visible teams and pages; a private team's pages are absent for a non-member", async () => {
    const open = await createPage(null, "Open");
    const secret = await createPage(null, "Secret", world.privateTeamId);
    const member = await app.inject({ method: "GET", url: url("/pages/tree"), headers: asMember() });
    expect(member.statusCode).toBe(200);
    const tree = PageTree.parse(member.json());
    expect(tree.pages.map((p) => p.id)).toContain(open);
    expect(tree.pages.map((p) => p.id)).not.toContain(secret);
    expect(tree.teams.map((t) => t.id)).not.toContain(world.privateTeamId);
    const owner = PageTree.parse((await app.inject({ method: "GET", url: url("/pages/tree"), headers: asOwner() })).json());
    expect(owner.pages.map((p) => p.id)).toContain(secret);
  });

  it("a non-member of the workspace gets 404 and no pin headers 400", async () => {
    const res = await app.inject({ method: "GET", url: url("/pages/tree"), headers: headersFor(outsiderId, OUTSIDER_COOKIE) });
    expect(res.statusCode).toBe(404);
    expect(ApiError.parse(res.json()).error.code).toBe("NOT_FOUND");
    const none = await app.inject({ method: "GET", url: url("/pages/tree"), headers: { cookie: `tn-fake=${OWNER_COOKIE}` } });
    expect(none.statusCode).toBe(400);
    expect(ApiError.parse(none.json()).error.code).toBe("ACCOUNT_REQUIRED");
  });
});

describe("createPage", () => {
  it("creates (201) and replays the same X-TN-Mutation-Id as the same page", async () => {
    const send = () =>
      app.inject({
        method: "POST",
        url: url("/pages"),
        headers: writeHeaders({ [MUTATION_HEADER]: "route-create-1" }),
        payload: { teamId: world.teamId, parentPageId: null, afterId: null, title: "Via route" },
      });
    const first = await send();
    expect(first.statusCode).toBe(201);
    const second = await send();
    expect(PageResponse.parse(second.json()).page.id).toBe(PageResponse.parse(first.json()).page.id);
  });

  it("a mismatched team is 400 INVALID_PARENT; an unknown parent 404; an invalid body 400", async () => {
    const parent = await createPage();
    const mismatch = await app.inject({
      method: "POST",
      url: url("/pages"),
      headers: writeHeaders(),
      payload: { teamId: world.privateTeamId, parentPageId: parent, afterId: null },
    });
    expect(mismatch.statusCode).toBe(400);
    expect(ApiError.parse(mismatch.json()).error.code).toBe("INVALID_PARENT");
    const unknown = await app.inject({
      method: "POST",
      url: url("/pages"),
      headers: writeHeaders(),
      payload: { teamId: world.teamId, parentPageId: newId(), afterId: null },
    });
    expect(unknown.statusCode).toBe(404);
    const invalid = await app.inject({ method: "POST", url: url("/pages"), headers: writeHeaders(), payload: { teamId: "nope" } });
    expect(invalid.statusCode).toBe(400);
    expect(ApiError.parse(invalid.json()).error.code).toBe("VALIDATION_FAILED");
  });
});

describe("getPage", () => {
  it("returns the page with breadcrumbs; a private team's page is 404 for a non-member", async () => {
    const root = await createPage(null, "Root");
    const child = await createPage(root, "Child");
    const res = await app.inject({ method: "GET", url: url(`/pages/${child}`), headers: asOwner() });
    expect(res.statusCode).toBe(200);
    const detail = PageDetail.parse(res.json());
    expect(detail.breadcrumbs.map((b) => b.title)).toEqual(["Root", "Child"]);
    expect(detail.canEdit).toBe(true);
    expect(detail.isDatabase).toBe(false);
    expect(detail.hasChildren).toBe(false);
    const parent = async () => PageDetail.parse((await app.inject({ method: "GET", url: url(`/pages/${root}`), headers: asOwner() })).json());
    expect((await parent()).hasChildren).toBe(true);
    await app.inject({ method: "POST", url: url(`/pages/${child}/trash`), headers: writeHeaders(), payload: {} });
    expect((await parent()).hasChildren).toBe(false);

    const secret = await createPage(null, "Secret", world.privateTeamId);
    const hidden = await app.inject({ method: "GET", url: url(`/pages/${secret}`), headers: asMember() });
    expect(hidden.statusCode).toBe(404);
    expect(ApiError.parse(hidden.json()).error.code).toBe("NOT_FOUND");
  });

  it("a malformed page id is 400", async () => {
    const res = await app.inject({ method: "GET", url: url("/pages/not-a-uuid"), headers: asOwner() });
    expect(res.statusCode).toBe(400);
    expect(ApiError.parse(res.json()).error.code).toBe("VALIDATION_FAILED");
  });
});

describe("patchPage", () => {
  it("patches the title with a matching If-Match, 409 STALE_VERSION otherwise, 400 for a malformed header", async () => {
    const page = await createPage(null, "Old");
    const ok = await app.inject({
      method: "PATCH",
      url: url(`/pages/${page}`),
      headers: writeHeaders({ [IF_MATCH_HEADER]: "1" }),
      payload: { title: "New" },
    });
    expect(ok.statusCode).toBe(200);
    expect(PageResponse.parse(ok.json()).page).toMatchObject({ title: "New", version: 2 });
    const stale = await app.inject({
      method: "PATCH",
      url: url(`/pages/${page}`),
      headers: writeHeaders({ [IF_MATCH_HEADER]: "1" }),
      payload: { title: "Again" },
    });
    expect(stale.statusCode).toBe(409);
    expect(ApiError.parse(stale.json()).error.code).toBe("STALE_VERSION");
    const bad = await app.inject({
      method: "PATCH",
      url: url(`/pages/${page}`),
      headers: writeHeaders({ [IF_MATCH_HEADER]: "abc" }),
      payload: { title: "Again" },
    });
    expect(bad.statusCode).toBe(400);
  });

  it("a page of a private team is 404 for a non-member", async () => {
    const secret = await createPage(null, "Secret", world.privateTeamId);
    const res = await app.inject({
      method: "PATCH",
      url: url(`/pages/${secret}`),
      headers: asMember({ origin: APP_ORIGIN, "content-type": "application/json" }),
      payload: { title: "x" },
    });
    expect(res.statusCode).toBe(404);
  });
});

describe("movePage", () => {
  it("moves a subtree to another team and replays the same mutation id", async () => {
    const parent = await createPage(null, "Mover");
    const child = await createPage(parent);
    const send = () =>
      app.inject({
        method: "POST",
        url: url(`/pages/${parent}/move`),
        headers: writeHeaders({ [MUTATION_HEADER]: "route-move-1" }),
        payload: { teamId: world.privateTeamId, parentPageId: null, afterId: null },
      });
    const first = await send();
    expect(first.statusCode).toBe(200);
    const body = MovePageResponse.parse(first.json());
    expect(body.page.teamId).toBe(world.privateTeamId);
    expect(new Set(body.movedIds)).toEqual(new Set([parent, child]));
    expect(MovePageResponse.parse((await send()).json())).toEqual(body);
  });

  it("a cycle is 400 INVALID_PARENT and an invisible destination team 404", async () => {
    const a = await createPage();
    const b = await createPage(a);
    const cycle = await app.inject({
      method: "POST",
      url: url(`/pages/${a}/move`),
      headers: writeHeaders(),
      payload: { teamId: world.teamId, parentPageId: b, afterId: null },
    });
    expect(cycle.statusCode).toBe(400);
    expect(ApiError.parse(cycle.json()).error.code).toBe("INVALID_PARENT");
    const hidden = await app.inject({
      method: "POST",
      url: url(`/pages/${a}/move`),
      headers: asMember({ origin: APP_ORIGIN, "content-type": "application/json" }),
      payload: { teamId: world.privateTeamId, parentPageId: null, afterId: null },
    });
    expect(hidden.statusCode).toBe(404);
  });
});

describe("trashPage", () => {
  it("trashes the subtree with an empty JSON body and replays", async () => {
    const parent = await createPage();
    const child = await createPage(parent);
    const send = () =>
      app.inject({
        method: "POST",
        url: url(`/pages/${parent}/trash`),
        headers: writeHeaders({ [MUTATION_HEADER]: "route-trash-1" }),
        payload: {},
      });
    const first = await send();
    expect(first.statusCode).toBe(200);
    const body = TrashPageResponse.parse(first.json());
    expect(new Set(body.trashedIds)).toEqual(new Set([parent, child]));
    expect(TrashPageResponse.parse((await send()).json())).toEqual(body);
  });

  it("an unknown page is 404 and a second trash 409 PAGE_TRASHED", async () => {
    const missing = await app.inject({ method: "POST", url: url(`/pages/${newId()}/trash`), headers: writeHeaders(), payload: {} });
    expect(missing.statusCode).toBe(404);
    const page = await createPage();
    await app.inject({ method: "POST", url: url(`/pages/${page}/trash`), headers: writeHeaders(), payload: {} });
    const again = await app.inject({ method: "POST", url: url(`/pages/${page}/trash`), headers: writeHeaders(), payload: {} });
    expect(again.statusCode).toBe(409);
    expect(ApiError.parse(again.json()).error.code).toBe("PAGE_TRASHED");
  });
});

describe("restorePage", () => {
  it("restores a trashed page; a live page is 409 NOT_TRASHED", async () => {
    const page = await createPage();
    const live = await app.inject({ method: "POST", url: url(`/pages/${page}/restore`), headers: writeHeaders(), payload: {} });
    expect(live.statusCode).toBe(409);
    expect(ApiError.parse(live.json()).error.code).toBe("NOT_TRASHED");
    await app.inject({ method: "POST", url: url(`/pages/${page}/trash`), headers: writeHeaders(), payload: {} });
    const send = () =>
      app.inject({
        method: "POST",
        url: url(`/pages/${page}/restore`),
        headers: writeHeaders({ [MUTATION_HEADER]: "route-restore-1" }),
        payload: {},
      });
    const first = await send();
    expect(first.statusCode).toBe(200);
    const body = RestorePageResponse.parse(first.json());
    expect(body).toMatchObject({ restoredTo: "original", restoredIds: [page] });
    expect(RestorePageResponse.parse((await send()).json())).toEqual(body);
  });
});

describe("deletePageForever", () => {
  it("deletes a trashed page; a live page is 409; a request without a body is 415", async () => {
    const page = await createPage();
    const live = await app.inject({ method: "DELETE", url: url(`/pages/${page}`), headers: writeHeaders(), payload: {} });
    expect(live.statusCode).toBe(409);
    expect(ApiError.parse(live.json()).error.code).toBe("NOT_TRASHED");
    await app.inject({ method: "POST", url: url(`/pages/${page}/trash`), headers: writeHeaders(), payload: {} });

    const bodiless = await app.inject({ method: "DELETE", url: url(`/pages/${page}`), headers: asOwner({ origin: APP_ORIGIN }) });
    expect(bodiless.statusCode).toBe(415);
    expect(ApiError.parse(bodiless.json()).error.code).toBe("UNSUPPORTED_MEDIA_TYPE");

    const res = await app.inject({ method: "DELETE", url: url(`/pages/${page}`), headers: writeHeaders(), payload: {} });
    expect(res.statusCode).toBe(200);
    expect(DeletePageResponse.parse(res.json()).deletedIds).toEqual([page]);
    const gone = await app.inject({ method: "GET", url: url(`/pages/${page}`), headers: asOwner() });
    expect(gone.statusCode).toBe(404);
  });

  it("a member without delete rights is 403", async () => {
    const page = await createPage();
    await app.inject({ method: "POST", url: url(`/pages/${page}/trash`), headers: writeHeaders(), payload: {} });
    const res = await app.inject({
      method: "DELETE",
      url: url(`/pages/${page}`),
      headers: asMember({ origin: APP_ORIGIN, "content-type": "application/json" }),
      payload: {},
    });
    expect(res.statusCode).toBe(403);
    expect(ApiError.parse(res.json()).error.code).toBe("FORBIDDEN");
  });
});

describe("listTrash", () => {
  it("lists trashed group roots, hides a private team from a non-member, and rejects a bad cursor", async () => {
    const page = await createPage(null, "Binned");
    const secret = await createPage(null, "Binned secret", world.privateTeamId);
    for (const id of [page, secret]) {
      await app.inject({ method: "POST", url: url(`/pages/${id}/trash`), headers: writeHeaders(), payload: {} });
    }
    const owner = TrashList.parse((await app.inject({ method: "GET", url: url("/trash?limit=50"), headers: asOwner() })).json());
    expect(owner.items.map((i) => i.id)).toEqual(expect.arrayContaining([page, secret]));
    const member = TrashList.parse((await app.inject({ method: "GET", url: url("/trash"), headers: asMember() })).json());
    expect(member.items.map((i) => i.id)).toContain(page);
    expect(member.items.map((i) => i.id)).not.toContain(secret);
    const bad = await app.inject({ method: "GET", url: url("/trash?cursor=zzz"), headers: asOwner() });
    expect(bad.statusCode).toBe(400);
    expect(ApiError.parse(bad.json()).error.code).toBe("VALIDATION_FAILED");
    const tooMany = await app.inject({ method: "GET", url: url("/trash?limit=51"), headers: asOwner() });
    expect(tooMany.statusCode).toBe(400);
  });
});

describe("documentation", () => {
  it("every route under /api/v1/workspaces is documented", () => {
    expectRoutesDocumented(app, "/api/v1/workspaces");
  });
});

describe("page format and cover over HTTP", () => {
  it("PATCH writes them; a non-https link and an unknown file are VALIDATION_FAILED", async () => {
    const pageId = await createPage();
    const patch = (payload: Record<string, unknown>) =>
      app.inject({ method: "PATCH", url: url(`/pages/${pageId}`), headers: writeHeaders(), payload });

    const ok = await patch({ fullWidth: true, cover: { v: 1, kind: "link", url: "https://example.com/a.png", positionY: 30 } });
    expect(ok.statusCode).toBe(200);
    expect(PageResponse.parse(ok.json()).page).toMatchObject({ fullWidth: true, smallText: false, cover: { kind: "link", positionY: 30 } });

    for (const cover of [{ v: 1, kind: "link", url: "http://example.com/a.png" }, { v: 1, kind: "file", fileId: newId() }]) {
      const res = await patch({ cover });
      expect(res.statusCode).toBe(400);
      expect(ApiError.parse(res.json()).error.code).toBe("VALIDATION_FAILED");
    }
  });
});
