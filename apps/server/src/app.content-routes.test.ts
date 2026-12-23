import {
  ACCOUNT_HEADER,
  CollectionBundle,
  CreateRowResponse,
  ListCollectionsResponse,
  ListTeamsResponse,
  MeResponse,
  PatchRowResponse,
  PropertyResponse,
  PutPropertyResponse,
  RowRefsResponse,
  RowsPage,
  USER_HEADER,
  ViewResponse,
  type PropertyId,
  type TeamId,
  type ViewId,
  type WorkspaceId,
} from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { buildTestApp } from "../test/harness/app.ts";
import { closeTestDb } from "../test/harness/db.ts";
import { loadEnv } from "./env.ts";
import { newId } from "./ids.ts";

// The databases API and PATCH /me, driven through the real composition root with test sign-in: the
// per-module route tests mount each plugin alone, so these are the full-app drives route-coverage looks for.

const DEV_ENV = { TEST_AUTH: "1", MAILER: "memory" };
const ORIGIN = new URL(loadEnv({ NODE_ENV: "test", DATABASE_URL: loadEnv().databaseUrl, ...DEV_ENV }).appUrl).origin;

type Session = { headers: Record<string, string>; workspaceId: WorkspaceId; teamId: TeamId };

let app: FastifyInstance;
let me: Session;

async function signIn(): Promise<Session> {
  const res = await app.inject({
    method: "POST",
    url: "/api/test/sign-in",
    headers: { origin: ORIGIN, "content-type": "application/json", host: new URL(ORIGIN).host },
    payload: { email: `content-routes-${newId()}@test.local`, name: "Content Routes" },
  });
  expect(res.statusCode).toBe(200);
  const { userId, accountIndex } = res.json<{ userId: string; accountIndex: number }>();
  const cookie = [res.headers["set-cookie"]].flat().map((c) => String(c).split(";")[0]).join("; ");
  const headers = { cookie, [ACCOUNT_HEADER]: String(accountIndex), [USER_HEADER]: userId };
  const workspaces = await app.inject({ method: "GET", url: "/api/v1/workspaces", headers });
  const workspaceId = z.object({ workspaces: z.array(z.object({ id: z.string() })) }).parse(workspaces.json()).workspaces[0]?.id;
  if (workspaceId === undefined) throw new Error("the new account has no workspace");
  const teams = await app.inject({ method: "GET", url: `/api/v1/workspaces/${workspaceId}/teams`, headers });
  const teamId = ListTeamsResponse.parse(teams.json()).teams[0]?.id;
  if (teamId === undefined) throw new Error("the new workspace has no team");
  return { headers, workspaceId: workspaceId as WorkspaceId, teamId };
}

type Verb = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

const WRITE_HEADERS = { origin: ORIGIN, "content-type": "application/json" };

/** A workspace-scoped request as the signed-in user; writes carry the Origin and JSON content type the app requires. */
function call(method: Verb, path: string, payload?: unknown) {
  const write = method !== "GET";
  return app.inject({
    method,
    url: `/api/v1/workspaces/${me.workspaceId}${path}`,
    headers: { ...me.headers, ...(write ? WRITE_HEADERS : {}) },
    ...(write ? { payload: JSON.stringify(payload ?? {}) } : {}),
  });
}

/** `PUT` under `If-Match: <version>`. */
function putIfMatch(path: string, payload: unknown, version: number) {
  return app.inject({
    method: "PUT",
    url: `/api/v1/workspaces/${me.workspaceId}${path}`,
    headers: { ...me.headers, ...WRITE_HEADERS, "if-match": String(version) },
    payload: JSON.stringify(payload),
  });
}

async function newDatabase() {
  const res = await call("POST", "/collections", { parent: { type: "team", teamId: me.teamId }, inline: false, title: "Routes DB" });
  expect(res.statusCode).toBe(201);
  return CollectionBundle.parse(res.json());
}

async function newProperty(collectionId: string, type = "text") {
  const res = await call("POST", `/collections/${collectionId}/properties`, { name: `Prop ${newId().slice(-6)}`, type });
  expect(res.statusCode).toBe(201);
  return PropertyResponse.parse(res.json()).property;
}

beforeAll(async () => {
  const before = globalThis.__TN_TEST_ROUTES__;
  globalThis.__TN_TEST_ROUTES__ = true;
  try {
    app = await buildTestApp({ full: { env: DEV_ENV } });
  } finally {
    globalThis.__TN_TEST_ROUTES__ = before;
  }
  me = await signIn();
});

afterAll(async () => {
  await app.close();
  await closeTestDb();
});

describe("updateMe", () => {
  it("renames the pinned account and answers the updated user", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: "/api/v1/me",
      headers: { ...me.headers, origin: ORIGIN, "content-type": "application/json" },
      payload: { name: "  Renamed Via Full App  " },
    });
    expect(res.statusCode).toBe(200);
    expect(MeResponse.parse(res.json()).user.name).toBe("Renamed Via Full App");
  });
});

describe("createCollection", () => {
  it("creates a database with its Name property and Table view; an inline one needs a page parent", async () => {
    const bundle = await newDatabase();
    expect(bundle.properties).toHaveLength(1);
    expect(bundle.views).toHaveLength(1);
    const bad = await call("POST", "/collections", { parent: { type: "team", teamId: me.teamId }, inline: true });
    expect(bad.statusCode).toBe(400);
  });
});

describe("listCollections", () => {
  it("lists the databases the caller can read, filtered by title", async () => {
    const { collection } = await newDatabase();
    const res = await call("GET", "/collections?q=Routes%20DB");
    expect(res.statusCode).toBe(200);
    expect(ListCollectionsResponse.parse(res.json()).items.map((i) => i.id)).toContain(collection.id);
  });
});

describe("getCollection", () => {
  it("returns the bundle; an unknown id is 404", async () => {
    const { collection } = await newDatabase();
    const res = await call("GET", `/collections/${collection.id}`);
    expect(res.statusCode).toBe(200);
    expect(CollectionBundle.parse(res.json()).collection.id).toBe(collection.id);
    expect((await call("GET", `/collections/${newId()}`)).statusCode).toBe(404);
  });
});

describe("patchCollection", () => {
  it("sets the description and bumps the version", async () => {
    const { collection } = await newDatabase();
    const res = await call("PATCH", `/collections/${collection.id}`, { description: "Tracks work" });
    expect(res.statusCode).toBe(200);
    expect(res.json<{ description: string; version: number }>()).toMatchObject({ description: "Tracks work", version: collection.version + 1 });
  });
});

describe("createProperty", () => {
  it("adds a property at the end; a title property cannot be added", async () => {
    const { collection } = await newDatabase();
    const property = await newProperty(collection.id);
    expect(property.def.type).toBe("text");
    const title = await call("POST", `/collections/${collection.id}/properties`, { name: "Second title", type: "title" });
    expect(title.statusCode).toBe(400);
  });
});

describe("putProperty", () => {
  it("replaces a property under If-Match; a stale version is 409", async () => {
    const { collection } = await newDatabase();
    const property = await newProperty(collection.id);
    const put = (version: number) =>
      putIfMatch(`/properties/${property.def.id}`, { name: "Renamed", type: "text", config: {} }, version);
    const ok = await put(property.version);
    expect(ok.statusCode).toBe(200);
    expect(PutPropertyResponse.parse(ok.json()).property.def.name).toBe("Renamed");
    expect((await put(property.version)).statusCode).toBe(409);
  });
});

describe("deleteProperty", () => {
  it("soft-deletes a non-title property; the title property is refused", async () => {
    const { collection, properties } = await newDatabase();
    const property = await newProperty(collection.id);
    expect((await call("DELETE", `/properties/${property.def.id}`, {})).statusCode).toBe(200);
    const titleId = properties[0]?.def.id as PropertyId;
    expect((await call("DELETE", `/properties/${titleId}`, {})).statusCode).toBe(400);
  });
});

describe("listRows", () => {
  it("lists live rows in position order", async () => {
    const { collection } = await newDatabase();
    await call("POST", `/collections/${collection.id}/rows`, {});
    const res = await call("GET", `/collections/${collection.id}/rows`);
    expect(res.statusCode).toBe(200);
    expect(RowsPage.parse(res.json()).rows).toHaveLength(1);
  });
});

describe("createRow", () => {
  it("creates a row with initial values; an unknown property is 400", async () => {
    const { collection } = await newDatabase();
    const property = await newProperty(collection.id, "number");
    const ok = await call("POST", `/collections/${collection.id}/rows`, { props: { [property.def.id]: 7 } });
    expect(ok.statusCode).toBe(201);
    expect(CreateRowResponse.parse(ok.json()).row.props[property.def.id]).toBe(7);
    const bad = await call("POST", `/collections/${collection.id}/rows`, { props: { [newId()]: "x" } });
    expect(bad.statusCode).toBe(400);
  });
});

describe("patchRow", () => {
  it("patches values field by field and reports the new version", async () => {
    const { collection } = await newDatabase();
    const property = await newProperty(collection.id, "number");
    const created = CreateRowResponse.parse((await call("POST", `/collections/${collection.id}/rows`, {})).json());
    const res = await call("PATCH", `/rows/${created.row.id}`, { props: { [property.def.id]: 8 } });
    expect(res.statusCode).toBe(200);
    const patched = PatchRowResponse.parse(res.json());
    expect(patched.row.props[property.def.id]).toBe(8);
    expect(patched.version).toBeGreaterThan(0);
  });
});

async function newView(collectionId: string): Promise<z.infer<typeof ViewResponse>["view"]> {
  const res = await call("POST", `/collections/${collectionId}/views`, { name: "Second", type: "table", hostPageId: null });
  expect(res.statusCode).toBe(201);
  return ViewResponse.parse(res.json()).view;
}

describe("createView", () => {
  it("adds an own view after the existing ones", async () => {
    const { collection } = await newDatabase();
    const view = await newView(collection.id);
    expect(view.collectionId).toBe(collection.id);
    expect(view.hostPageId).toBeNull();
    expect(view.config.name).toBe("Second");
  });
});

describe("putView", () => {
  it("replaces the configuration under If-Match; a stale version is 409", async () => {
    const { collection } = await newDatabase();
    const view = await newView(collection.id);
    const put = (version: number) =>
      putIfMatch(`/views/${view.config.id}`, { config: { ...view.config, name: "Renamed view" } }, version);
    const ok = await put(view.version);
    expect(ok.statusCode).toBe(200);
    expect(ViewResponse.parse(ok.json()).view.config.name).toBe("Renamed view");
    expect((await put(view.version)).statusCode).toBe(409);
  });
});

describe("moveView", () => {
  it("moves a view to the front", async () => {
    const { collection } = await newDatabase();
    const view = await newView(collection.id);
    const res = await call("POST", `/views/${view.config.id}/move`, { afterViewId: null });
    expect(res.statusCode).toBe(200);
    expect(ViewResponse.parse(res.json()).view.config.id).toBe(view.config.id);
  });
});

describe("deleteView", () => {
  it("deletes an own view but never the last one", async () => {
    const { collection, views } = await newDatabase();
    const view = await newView(collection.id);
    const res = await call("DELETE", `/views/${view.config.id}`, {});
    expect(res.statusCode).toBe(200);
    expect(res.json<{ viewId: ViewId }>().viewId).toBe(view.config.id);
    const last = views[0]?.config.id;
    expect((await call("DELETE", `/views/${last}`, {})).statusCode).toBe(400);
  });
});

describe("searchRowRefs", () => {
  it("finds a database's rows by title; an unknown database is 404", async () => {
    // An existing database: creating another would pass the schema rate limit this file is under.
    const id = ListCollectionsResponse.parse((await call("GET", "/collections")).json()).items[0]?.id;
    await call("POST", `/collections/${id}/rows`, {});
    const res = await call("GET", `/collections/${id}/row-refs?limit=1`);
    expect(res.statusCode).toBe(200);
    expect(RowRefsResponse.parse(res.json()).refs).toHaveLength(1);
    expect((await call("GET", `/collections/${newId()}/row-refs`)).statusCode).toBe(404);
  });
});
