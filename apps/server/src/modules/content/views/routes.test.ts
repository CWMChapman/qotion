import {
  ACCOUNT_HEADER,
  ApiError,
  DeleteViewResponse,
  IF_MATCH_HEADER,
  MUTATION_HEADER,
  USER_HEADER,
  ViewResponse,
  type UserId,
} from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp } from "../../../../test/harness/app.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { createFakeAuth } from "../../../../test/harness/fake-auth.ts";
import { expectRoutesDocumented } from "../../../../test/harness/openapi.ts";
import { seedCollection } from "../../../../test/harness/seed-database.ts";
import { scopedRead } from "../../../db/scoped.ts";
import { ctxPlugin } from "../../../http/ctx.ts";
import { securityPlugin } from "../../../http/security.ts";
import { newId } from "../../../ids.ts";
import { getUsersByIds } from "../../identity/index.ts";
import { seedPagesWorld } from "../pages/test-helpers.ts";
import { viewsPlugin } from "./public.ts";
import { createTestViews } from "./test-helpers.ts";

const APP_ORIGIN = "http://localhost:3000";
const db = getTestDb();
const viewsTest = createTestViews(db);
const auth = createFakeAuth();

type World = Awaited<ReturnType<typeof seedPagesWorld>>;
let app: FastifyInstance;
let world: World;
let collectionId: string;
let defaultViewId: string;

const OWNER_COOKIE = "dev-views-owner";
const MEMBER_COOKIE = "dev-views-member";

function headersFor(userId: UserId, cookie: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    cookie: `tn-fake=${cookie}`,
    [ACCOUNT_HEADER]: "0",
    [USER_HEADER]: userId,
    origin: APP_ORIGIN,
    "content-type": "application/json",
    ...extra,
  };
}

const asOwner = (extra?: Record<string, string>) => headersFor(world.ownerId, OWNER_COOKIE, extra);
const asMember = (extra?: Record<string, string>) => headersFor(world.memberId, MEMBER_COOKIE, extra);
const url = (path: string) => `/api/v1/workspaces/${world.workspaceId}${path}`;

beforeAll(async () => {
  world = await seedPagesWorld(db);
  const seeded = await seedCollection(scopedRead(db.orm, world.workspaceId), { teamId: world.teamId, createdBy: world.ownerId });
  collectionId = seeded.collection;
  defaultViewId = seeded.viewId;

  const [owner, member] = await getUsersByIds(db, [world.ownerId, world.memberId]);
  if (owner === undefined || member === undefined) throw new Error("seeded users are missing");
  auth.addDevice(OWNER_COOKIE, [owner]);
  auth.addDevice(MEMBER_COOKIE, [member]);

  app = await buildTestApp({
    plugins: [
      {
        plugin: async (a) => {
          await a.register(securityPlugin, { appOrigin: APP_ORIGIN, webMode: "off", nodeEnv: "test", scriptHashes: [], hmr: null });
          await a.register(ctxPlugin, { auth, newId });
          await a.register(viewsPlugin, { views: viewsTest.service, access: viewsTest.access });
        },
      },
    ],
  });
});

afterAll(async () => {
  await app.close();
  await closeTestDb();
});

describe("views HTTP routes", () => {
  it("documents every route with strict OpenAPI metadata", () => {
    expectRoutesDocumented(app, "/api/v1/workspaces", { strict: true });
  });

  it("POST /collections/:id/views creates, PUT /views/:id updates, POST /views/:id/move moves, DELETE /views/:id deletes", async () => {
    const createRes = await app.inject({
      method: "POST",
      url: url(`/collections/${collectionId}/views`),
      headers: asOwner({ [MUTATION_HEADER]: newId() }),
      payload: { name: "Board", type: "board", hostPageId: null, afterViewId: defaultViewId },
    });
    expect(createRes.statusCode).toBe(201);
    const created = ViewResponse.parse(createRes.json());
    expect(created.view.config.name).toBe("Board");
    const viewId = created.view.config.id;

    // Missing If-Match -> 400 ApiError
    const missingIfMatch = await app.inject({
      method: "PUT",
      url: url(`/views/${viewId}`),
      headers: asOwner(),
      payload: { config: created.view.config },
    });
    expect(missingIfMatch.statusCode).toBe(400);
    expect(ApiError.parse(missingIfMatch.json()).error.code).toBe("VALIDATION_FAILED");

    // Stale If-Match -> 409 STALE_VERSION
    const stale = await app.inject({
      method: "PUT",
      url: url(`/views/${viewId}`),
      headers: asOwner({ [IF_MATCH_HEADER]: "99" }),
      payload: { config: created.view.config },
    });
    expect(stale.statusCode).toBe(409);
    expect(ApiError.parse(stale.json()).error.code).toBe("STALE_VERSION");

    // Valid PUT -> 200
    const putRes = await app.inject({
      method: "PUT",
      url: url(`/views/${viewId}`),
      headers: asOwner({ [IF_MATCH_HEADER]: "1" }),
      payload: { config: { ...created.view.config, name: "Board 2" } },
    });
    expect(putRes.statusCode).toBe(200);
    expect(ViewResponse.parse(putRes.json()).view.version).toBe(2);

    // Move -> 200
    const moveRes = await app.inject({
      method: "POST",
      url: url(`/views/${viewId}/move`),
      headers: asOwner(),
      payload: { afterViewId: null },
    });
    expect(moveRes.statusCode).toBe(200);
    expect(ViewResponse.parse(moveRes.json()).view.version).toBe(3);

    // DELETE rejects non-empty body
    const badDelete = await app.inject({
      method: "DELETE",
      url: url(`/views/${viewId}`),
      headers: asOwner(),
      payload: { clientMutationId: "x" },
    });
    expect(badDelete.statusCode).toBe(400);
    expect(ApiError.parse(badDelete.json()).error.code).toBe("VALIDATION_FAILED");

    // DELETE with strict {} -> 200
    const delRes = await app.inject({
      method: "DELETE",
      url: url(`/views/${viewId}`),
      headers: asOwner(),
      payload: {},
    });
    expect(delRes.statusCode).toBe(200);
    expect(DeleteViewResponse.parse(delRes.json())).toEqual({ viewId });
  });

  it("returns 404 ApiError for private-team view accessed by non-member", async () => {
    const privCol = await seedCollection(scopedRead(db.orm, world.workspaceId), { teamId: world.privateTeamId, createdBy: world.ownerId });
    const res = await app.inject({
      method: "POST",
      url: url(`/views/${privCol.viewId}/move`),
      headers: asMember(),
      payload: { afterViewId: null },
    });
    expect(res.statusCode).toBe(404);
    expect(ApiError.parse(res.json()).error.code).toBe("NOT_FOUND");
  });
});

describe("duplicateView", () => {
  it("duplicates a view with '<name> (copy)' right after the original and replays idempotently", async () => {
    const col = await seedCollection(scopedRead(db.orm, world.workspaceId), { teamId: world.teamId, createdBy: world.ownerId });
    const mutId = newId();
    const res = await app.inject({
      method: "POST",
      url: url(`/views/${col.viewId}/duplicate`),
      headers: { ...asOwner(), "x-tn-mutation-id": mutId },
      payload: {},
    });
    expect(res.statusCode).toBe(201);
    const dup = ViewResponse.parse(res.json());
    expect(dup.view.config.name).toBe("Table (copy)");
    expect(dup.view.config.id).not.toBe(col.viewId);
    expect(dup.view.collectionId).toBe(col.collection);

    const replay = await app.inject({
      method: "POST",
      url: url(`/views/${col.viewId}/duplicate`),
      headers: { ...asOwner(), "x-tn-mutation-id": mutId },
      payload: {},
    });
    expect(replay.statusCode).toBe(201);
    expect(ViewResponse.parse(replay.json())).toEqual(dup);
  });
});
