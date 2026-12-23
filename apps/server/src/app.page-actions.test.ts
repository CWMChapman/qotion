import {
  ACCOUNT_HEADER,
  CollectionBundle,
  DeleteFavoriteResponse,
  DuplicatePageResponse,
  FavoriteList,
  FavoriteResponse,
  ListTeamsResponse,
  PageResponse,
  USER_HEADER,
  ViewResponse,
  type TeamId,
  type WorkspaceId,
} from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { buildTestApp } from "../test/harness/app.ts";
import { closeTestDb } from "../test/harness/db.ts";
import { loadEnv } from "./env.ts";
import { newId } from "./ids.ts";

const DEV_ENV = { TEST_AUTH: "1", MAILER: "memory" };
const ORIGIN = new URL(loadEnv({ NODE_ENV: "test", DATABASE_URL: loadEnv().databaseUrl, ...DEV_ENV }).appUrl).origin;
const WRITE_HEADERS = { origin: ORIGIN, "content-type": "application/json" };

type Session = { headers: Record<string, string>; workspaceId: WorkspaceId; teamId: TeamId };

let app: FastifyInstance;
let owner: Session;
let outsider: Session;

async function signIn(tag: string): Promise<Session> {
  const res = await app.inject({
    method: "POST",
    url: "/api/test/sign-in",
    headers: { ...WRITE_HEADERS, host: new URL(ORIGIN).host },
    payload: { email: `page-actions-${tag}-${newId()}@test.local`, name: `User ${tag}` },
  });
  expect(res.statusCode).toBe(200);
  const { userId, accountIndex } = res.json<{ userId: string; accountIndex: number }>();
  const cookie = [res.headers["set-cookie"]].flat().map((c) => String(c).split(";")[0]).join("; ");
  const headers = { cookie, [ACCOUNT_HEADER]: String(accountIndex), [USER_HEADER]: userId };
  const workspaces = await app.inject({ method: "GET", url: "/api/v1/workspaces", headers });
  const workspaceId = z.object({ workspaces: z.array(z.object({ id: z.string() })) }).parse(workspaces.json()).workspaces[0]?.id;
  if (workspaceId === undefined) throw new Error("missing workspace");
  const teams = await app.inject({ method: "GET", url: `/api/v1/workspaces/${workspaceId}/teams`, headers });
  const teamId = ListTeamsResponse.parse(teams.json()).teams[0]?.id;
  if (teamId === undefined) throw new Error("missing team");
  return { headers, workspaceId: workspaceId as WorkspaceId, teamId };
}

beforeAll(async () => {
  const before = globalThis.__TN_TEST_ROUTES__;
  globalThis.__TN_TEST_ROUTES__ = true;
  try {
    app = await buildTestApp({ full: { env: DEV_ENV } });
  } finally {
    globalThis.__TN_TEST_ROUTES__ = before;
  }
  owner = await signIn("owner");
  outsider = await signIn("outsider");
});

afterAll(async () => {
  if (app !== undefined) await app.close();
  await closeTestDb();
});

const url = (s: Session, path: string) => `/api/v1/workspaces/${s.workspaceId}${path}`;

describe("full-app page actions: duplicate + favorites", () => {
  it("duplicates pages, collections, and views, and manages favorites end-to-end", async () => {
    const createRes = await app.inject({
      method: "POST",
      url: url(owner, "/pages"),
      headers: { ...owner.headers, ...WRITE_HEADERS },
      payload: { teamId: owner.teamId, parentPageId: null, afterId: null, title: "FullApp Page" },
    });
    expect(createRes.statusCode).toBe(201);
    const pageId = PageResponse.parse(createRes.json()).page.id;

    const dupPageRes = await app.inject({
      method: "POST",
      url: url(owner, `/pages/${pageId}/duplicate`),
      headers: { ...owner.headers, ...WRITE_HEADERS },
      payload: {},
    });
    expect(dupPageRes.statusCode).toBe(201);
    const dupPage = DuplicatePageResponse.parse(dupPageRes.json()).page;
    expect(dupPage.title).toBe("FullApp Page (copy)");

    // Favorites add, list, reorder, remove
    const fav1 = await app.inject({
      method: "PUT",
      url: url(owner, `/favorites/${pageId}`),
      headers: { ...owner.headers, ...WRITE_HEADERS },
      payload: {},
    });
    expect(fav1.statusCode).toBe(200);
    expect(FavoriteResponse.parse(fav1.json()).item.pageId).toBe(pageId);

    const fav2 = await app.inject({
      method: "PUT",
      url: url(owner, `/favorites/${dupPage.id}`),
      headers: { ...owner.headers, ...WRITE_HEADERS },
      payload: {},
    });
    expect(fav2.statusCode).toBe(200);

    const reorderRes = await app.inject({
      method: "PATCH",
      url: url(owner, "/favorites/reorder"),
      headers: { ...owner.headers, ...WRITE_HEADERS },
      payload: { pageId: dupPage.id, afterPageId: null },
    });
    expect(reorderRes.statusCode).toBe(200);

    const listRes = await app.inject({ method: "GET", url: url(owner, "/favorites"), headers: owner.headers });
    expect(listRes.statusCode).toBe(200);
    expect(FavoriteList.parse(listRes.json()).items.map((i) => i.pageId)).toEqual([dupPage.id, pageId]);

    const delRes = await app.inject({
      method: "DELETE",
      url: url(owner, `/favorites/${pageId}`),
      headers: { ...owner.headers, ...WRITE_HEADERS },
      payload: {},
    });
    expect(delRes.statusCode).toBe(200);
    expect(DeleteFavoriteResponse.parse(delRes.json()).pageId).toBe(pageId);

    // Collections & views duplicate
    const colRes = await app.inject({
      method: "POST",
      url: url(owner, "/collections"),
      headers: { ...owner.headers, ...WRITE_HEADERS },
      payload: { parent: { type: "team", teamId: owner.teamId }, title: "FullApp DB", inline: false },
    });
    expect(colRes.statusCode).toBe(201);
    const col = CollectionBundle.parse(colRes.json());

    const dupViewRes = await app.inject({
      method: "POST",
      url: url(owner, `/views/${col.views[0]!.config.id}/duplicate`),
      headers: { ...owner.headers, ...WRITE_HEADERS },
      payload: {},
    });
    expect(dupViewRes.statusCode).toBe(201);
    expect(ViewResponse.parse(dupViewRes.json()).view.config.name).toBe("Table (copy)");

    const dupColRes = await app.inject({
      method: "POST",
      url: url(owner, `/collections/${col.collection.id}/duplicate`),
      headers: { ...owner.headers, ...WRITE_HEADERS },
      payload: {},
    });
    expect(dupColRes.statusCode).toBe(201);
    expect(CollectionBundle.parse(dupColRes.json()).collection.title).toBe("FullApp DB (copy)");

    // Outsider gets 404 on owner's workspace
    const outsiderRes = await app.inject({
      method: "GET",
      url: `/api/v1/workspaces/${owner.workspaceId}/favorites`,
      headers: outsider.headers,
    });
    expect(outsiderRes.statusCode).toBe(404);
  });
});
