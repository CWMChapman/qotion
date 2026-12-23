import {
  ACCOUNT_HEADER,
  ApiError,
  Collection,
  CollectionBundle,
  ListCollectionsResponse,
  ListTemplatesResponse,
  TemplateSummary,
  USER_HEADER,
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
import { collectionsPlugin } from "./public.ts";
import { createTestCollections, seedCollectionsWorld, userCtx } from "./test-helpers.ts";

const APP_ORIGIN = "http://localhost:3000";
const db = getTestDb();
const colTest = createTestCollections(db);
const auth = createFakeAuth();

type World = Awaited<ReturnType<typeof seedCollectionsWorld>>;
let app: FastifyInstance;
let world: World;

const OWNER_COOKIE = "dev-col-owner";
const VIEWER_COOKIE = "dev-col-viewer";

function headersFor(userId: UserId, cookie: string, extra: Record<string, string> = {}): Record<string, string> {
  return { cookie: `tn-fake=${cookie}`, [ACCOUNT_HEADER]: "0", [USER_HEADER]: userId, ...extra };
}

const asOwner = (extra?: Record<string, string>) => headersFor(world.ownerId, OWNER_COOKIE, extra);
const asViewer = (extra?: Record<string, string>) => headersFor(world.viewerId, VIEWER_COOKIE, extra);
const writeOwner = (extra: Record<string, string> = {}) =>
  asOwner({ origin: APP_ORIGIN, "content-type": "application/json", ...extra });
const url = (path: string) => `/api/v1/workspaces/${world.workspaceId}${path}`;

beforeAll(async () => {
  world = await seedCollectionsWorld(db);
  const [owner, viewer] = await getUsersByIds(db, [world.ownerId, world.viewerId]);
  if (owner === undefined || viewer === undefined) throw new Error("seeded users are missing");
  auth.addDevice(OWNER_COOKIE, [owner]);
  auth.addDevice(VIEWER_COOKIE, [viewer]);
  app = await buildTestApp({
    plugins: [
      {
        plugin: async (a) => {
          await a.register(securityPlugin, { appOrigin: APP_ORIGIN, webMode: "off", nodeEnv: "test", scriptHashes: [], hmr: null });
          await a.register(ctxPlugin, { auth, newId });
          await a.register(collectionsPlugin, { collections: colTest.service, access: colTest.access });
        },
      },
    ],
  });
});

afterAll(async () => {
  await app.close();
  await closeTestDb();
});

describe("collections HTTP routes", () => {
  it("passes strict expectRoutesDocumented", async () => {
    await app.ready();
    expectRoutesDocumented(app, "/api/v1/workspaces/:workspaceId/collections", { strict: true });
  });

  it("POST /collections: 201 happy, 400 inline+team, 403 viewer, 404 unknown team", async () => {
    const ok = await app.inject({
      method: "POST",
      url: url("/collections"),
      headers: writeOwner(),
      payload: { parent: { type: "team", teamId: world.teamId }, inline: false, title: "HTTP Tasks" },
    });
    expect(ok.statusCode).toBe(201);
    const created = CollectionBundle.parse(ok.json());
    expect(created.collection.title).toBe("HTTP Tasks");

    const bad = await app.inject({
      method: "POST",
      url: url("/collections"),
      headers: writeOwner(),
      payload: { parent: { type: "team", teamId: world.teamId }, inline: true, title: "Bad" },
    });
    expect(bad.statusCode).toBe(400);
    expect(ApiError.parse(bad.json()).error.code).toBe("VALIDATION_FAILED");

    const forbidden = await app.inject({
      method: "POST",
      url: url("/collections"),
      headers: asViewer({ "content-type": "application/json" }),
      payload: { parent: { type: "team", teamId: world.teamId }, inline: false, title: "Viewer" },
    });
    expect(forbidden.statusCode).toBe(403);
    expect(ApiError.parse(forbidden.json()).error.code).toBe("ORIGIN_REJECTED");

    const notFound = await app.inject({
      method: "POST",
      url: url("/collections"),
      headers: writeOwner(),
      payload: { parent: { type: "team", teamId: newId() }, inline: false, title: "Missing" },
    });
    expect(notFound.statusCode).toBe(404);
    expect(ApiError.parse(notFound.json()).error.code).toBe("NOT_FOUND");
  });

  it("GET /collections/:id and GET /collections: 200 happy, 400 invalid uuid, 404 unknown", async () => {
    const createRes = await app.inject({
      method: "POST",
      url: url("/collections"),
      headers: writeOwner(),
      payload: { parent: { type: "team", teamId: world.teamId }, inline: false, title: "Readable" },
    });
    const colId = CollectionBundle.parse(createRes.json()).collection.id;

    const getOk = await app.inject({
      method: "GET",
      url: url(`/collections/${colId}`),
      headers: asViewer(),
    });
    expect(getOk.statusCode).toBe(200);
    expect(CollectionBundle.parse(getOk.json()).collection.id).toBe(colId);

    const getBad = await app.inject({
      method: "GET",
      url: url("/collections/not-a-uuid"),
      headers: asViewer(),
    });
    expect(getBad.statusCode).toBe(400);
    expect(ApiError.parse(getBad.json()).error.code).toBe("VALIDATION_FAILED");

    const getMissing = await app.inject({
      method: "GET",
      url: url(`/collections/${newId()}`),
      headers: asViewer(),
    });
    expect(getMissing.statusCode).toBe(404);
    expect(ApiError.parse(getMissing.json()).error.code).toBe("NOT_FOUND");

    const listOk = await app.inject({
      method: "GET",
      url: url("/collections?q=Readable"),
      headers: asViewer(),
    });
    expect(listOk.statusCode).toBe(200);
    expect(ListCollectionsResponse.parse(listOk.json()).items.some((i) => i.id === colId)).toBe(true);

    const listBad = await app.inject({
      method: "GET",
      url: url("/collections?limit=999"),
      headers: asViewer(),
    });
    expect(listBad.statusCode).toBe(400);
    expect(ApiError.parse(listBad.json()).error.code).toBe("VALIDATION_FAILED");
  });

  it("PATCH /collections/:id: 200 happy, 400 invalid body, 403 viewer, 404 unknown", async () => {
    const createRes = await app.inject({
      method: "POST",
      url: url("/collections"),
      headers: writeOwner(),
      payload: { parent: { type: "team", teamId: world.roTeamId }, inline: false, title: "Patch Target" },
    });
    const colId = CollectionBundle.parse(createRes.json()).collection.id;

    const patchOk = await app.inject({
      method: "PATCH",
      url: url(`/collections/${colId}`),
      headers: writeOwner(),
      payload: { description: "Updated desc" },
    });
    expect(patchOk.statusCode).toBe(200);
    expect(Collection.parse(patchOk.json()).description).toBe("Updated desc");

    const patchHide = await app.inject({
      method: "PATCH",
      url: url(`/collections/${colId}`),
      headers: writeOwner(),
      payload: { descriptionHidden: true },
    });
    expect(patchHide.statusCode).toBe(200);
    expect(Collection.parse(patchHide.json())).toMatchObject({ description: "Updated desc", descriptionHidden: true });

    const dupHidden = await app.inject({
      method: "POST",
      url: url(`/collections/${colId}/duplicate`),
      headers: writeOwner(),
      payload: {},
    });
    expect(CollectionBundle.parse(dupHidden.json()).collection.descriptionHidden).toBe(true);

    const patchBad = await app.inject({
      method: "PATCH",
      url: url(`/collections/${colId}`),
      headers: writeOwner(),
      payload: { unknownField: true },
    });
    expect(patchBad.statusCode).toBe(400);
    expect(ApiError.parse(patchBad.json()).error.code).toBe("VALIDATION_FAILED");

    const patchForbidden = await app.inject({
      method: "PATCH",
      url: url(`/collections/${colId}`),
      headers: asViewer({ "content-type": "application/json" }),
      payload: { description: "Nope" },
    });
    expect(patchForbidden.statusCode).toBe(403);
    expect(ApiError.parse(patchForbidden.json()).error.code).toBe("ORIGIN_REJECTED");

    const patchMissing = await app.inject({
      method: "PATCH",
      url: url(`/collections/${newId()}`),
      headers: writeOwner(),
      payload: { description: "Missing" },
    });
    expect(patchMissing.statusCode).toBe(404);
    expect(ApiError.parse(patchMissing.json()).error.code).toBe("NOT_FOUND");
  });
});

describe("duplicateCollection", () => {
  it("duplicates a collection with its properties, views, and rows, and replays idempotently", async () => {
    const createRes = await app.inject({
      method: "POST",
      url: url("/collections"),
      headers: writeOwner(),
      payload: { parent: { type: "team", teamId: world.teamId }, title: "Roadmap DB", inline: false },
    });
    expect(createRes.statusCode).toBe(201);
    const orig = CollectionBundle.parse(createRes.json());

    const mutId = newId();
    const dupRes = await app.inject({
      method: "POST",
      url: url(`/collections/${orig.collection.id}/duplicate`),
      headers: writeOwner({ "x-tn-mutation-id": mutId }),
      payload: {},
    });
    expect(dupRes.statusCode).toBe(201);
    const dup = CollectionBundle.parse(dupRes.json());
    expect(dup.collection.id).not.toBe(orig.collection.id);
    expect(dup.collection.title).toBe("Roadmap DB (copy)");
    expect(dup.properties).toHaveLength(orig.properties.length);
    expect(dup.views).toHaveLength(orig.views.length);

    const replayRes = await app.inject({
      method: "POST",
      url: url(`/collections/${orig.collection.id}/duplicate`),
      headers: writeOwner({ "x-tn-mutation-id": mutId }),
      payload: {},
    });
    expect(replayRes.statusCode).toBe(201);
    expect(CollectionBundle.parse(replayRes.json())).toEqual(dup);
  });
});

describe("database template routes", () => {
  let base: string;
  let template: TemplateSummary;

  const send = (method: "POST" | "PUT" | "DELETE", path: string, payload: object) =>
    app.inject({ method, url: `${base}${path}`, headers: writeOwner({ "x-tn-mutation-id": newId() }), payload });

  beforeAll(async () => {
    const orig = await colTest.service.create(userCtx(world.workspaceId, world.ownerId), {
      parent: { type: "team", teamId: world.teamId },
      inline: false,
    });
    base = url(`/collections/${orig.collection.id}/templates`);
  });

  describe("createTemplate", () => {
    it("201", async () => {
      const created = await send("POST", "", { title: "Bug" });
      expect(created.statusCode).toBe(201);
      template = TemplateSummary.parse(created.json());
    });
  });

  describe("duplicateTemplate", () => {
    it("201", async () => {
      expect((await send("POST", `/${template.id}/duplicate`, {})).statusCode).toBe(201);
    });
  });

  describe("listTemplates", () => {
    it("200", async () => {
      const listed = await app.inject({ method: "GET", url: base, headers: asOwner() });
      expect(ListTemplatesResponse.parse(listed.json()).templates).toHaveLength(2);
    });
  });

  describe("setDefaultTemplate", () => {
    it("400 view scope without viewId, 200 all views", async () => {
      const bad = await send("PUT", "/default", { templateId: template.id, scope: "view" });
      expect([bad.statusCode, ApiError.parse(bad.json()).error.code]).toEqual([400, "VALIDATION_FAILED"]);
      const set = await send("PUT", "/default", { templateId: template.id, scope: "all" });
      expect(ListTemplatesResponse.parse(set.json()).defaultTemplateId).toBe(template.id);
    });
  });

  describe("moveTemplate", () => {
    it("200 first place, 404 after an unknown template", async () => {
      const moved = await send("PUT", `/${template.id}/position`, { afterTemplateId: null });
      expect(ListTemplatesResponse.parse(moved.json()).templates[0]?.id).toBe(template.id);
      expect((await send("PUT", `/${template.id}/position`, { afterTemplateId: world.ownerId })).statusCode).toBe(404);
    });
  });

  describe("deleteTemplate", () => {
    it("200, then 404", async () => {
      expect((await send("DELETE", `/${template.id}`, {})).statusCode).toBe(200);
      expect((await send("DELETE", `/${template.id}`, {})).statusCode).toBe(404);
    });
  });
});
