import {
  ACCOUNT_HEADER,
  ApiError,
  CreateRowResponse,
  IF_MATCH_HEADER,
  OptionId,
  PatchRowResponse,
  RowsPage,
  USER_HEADER,
  type RowId,
  type UserId,
} from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp } from "../../../../test/harness/app.ts";
import { seedPage } from "../../../../test/harness/content.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { createFakeAuth } from "../../../../test/harness/fake-auth.ts";
import { expectRoutesDocumented } from "../../../../test/harness/openapi.ts";
import { seedCollection, seedRows } from "../../../../test/harness/seed-database.ts";
import { ctxPlugin } from "../../../http/ctx.ts";
import { rateLimitPlugin } from "../../../http/rate-limit.ts";
import { securityPlugin } from "../../../http/security.ts";
import { newId } from "../../../ids.ts";
import { scoped } from "../../../db/scoped.ts";
import { runInTx } from "../../../db/tx.ts";
import { getUsersByIds } from "../../identity/index.ts";
import { seedMember, seedTeam, seedTeamMember, seedWorkspace } from "../../workspaces/test-helpers.ts";
import { loadCollectionSchema } from "../schema/read.ts";
import { rowsPlugin } from "./public.ts";
import { createTestRows } from "./test-helpers.ts";

const APP_ORIGIN = "http://localhost:3000";
const WRITE_BURST_MAX = 4;
const db = getTestDb();
const rowsTest = createTestRows(db);
const auth = createFakeAuth();

type World = Awaited<ReturnType<typeof seedWorld>>;
let app: FastifyInstance;
let world: World;

const OWNER_COOKIE = "dev-rows-owner";
const MEMBER_COOKIE = "dev-rows-member";
const ORIGIN_COOKIE = "dev-rows-origin";
const BURST_COOKIE = "dev-rows-burst";

function headersFor(userId: UserId, cookie: string, extra: Record<string, string> = {}): Record<string, string> {
  return { cookie: `tn-fake=${cookie}`, [ACCOUNT_HEADER]: "0", [USER_HEADER]: userId, ...extra };
}

const asOwner = (extra?: Record<string, string>) => headersFor(world.ownerId, OWNER_COOKIE, extra);
const asMember = (extra?: Record<string, string>) => headersFor(world.memberId, MEMBER_COOKIE, extra);
const asOriginUser = (extra?: Record<string, string>) => headersFor(world.originUserId, ORIGIN_COOKIE, extra);
const asBurst = (extra?: Record<string, string>) => headersFor(world.burstId, BURST_COOKIE, extra);
const writeHeaders = (extra: Record<string, string> = {}) =>
  asOwner({ origin: APP_ORIGIN, "content-type": "application/json", ...extra });
const url = (path: string) => `/api/v1/workspaces/${world.workspaceId}${path}`;

async function seedWorld() {
  const { workspaceId, teamId, userId: ownerId } = await seedWorkspace(db);
  const { userId: memberId } = await seedMember(db, { workspaceId });
  const { userId: originUserId } = await seedMember(db, { workspaceId });
  const { userId: burstId } = await seedMember(db, { workspaceId });
  const privateTeamId = await seedTeam(db, { workspaceId, name: "Private", visibility: "private" });
  await seedTeamMember(db, { workspaceId, teamId: privateTeamId, userId: ownerId, role: "owner" });

  const seeded = await runInTx(db.pool, async (tx) => {
    const s = scoped(tx, workspaceId);
    const collection = await seedCollection(s, {
      teamId,
      createdBy: ownerId,
      properties: [{ type: "status" }],
    });
    const rowIds = await seedRows(s, collection.collection, 3);
    const burstRowIds = await seedRows(s, collection.collection, 1);
    const schema = await loadCollectionSchema(s, collection.collection);
    const statusDef = schema?.properties.find((p) => p.type === "status");
    if (statusDef === undefined || statusDef.type !== "status") throw new Error("missing status property");
    const [firstOption, secondOption] = statusDef.config.options;
    if (firstOption === undefined || secondOption === undefined) throw new Error("missing status options");
    const privateCollection = await seedCollection(s, { teamId: privateTeamId, createdBy: ownerId });
    const privateRowIds = await seedRows(s, privateCollection.collection, 1);
    const plainPageId = await seedPage(tx.orm, { workspaceId, teamId, createdBy: ownerId, title: "Plain" });
    return {
      collectionId: collection.collection,
      titleId: collection.titleId,
      statusId: statusDef.id,
      optTodo: firstOption.id,
      optDone: secondOption.id,
      rowIds,
      burstRowIds,
      privateCollectionId: privateCollection.collection,
      privateRowId: privateRowIds[0],
      plainPageId,
    };
  });

  const [owner, member, originUser, burst] = await getUsersByIds(db, [ownerId, memberId, originUserId, burstId]);
  if (owner === undefined || member === undefined || originUser === undefined || burst === undefined) {
    throw new Error("seeded users are missing");
  }
  auth.addDevice(OWNER_COOKIE, [owner]);
  auth.addDevice(MEMBER_COOKIE, [member]);
  auth.addDevice(ORIGIN_COOKIE, [originUser]);
  auth.addDevice(BURST_COOKIE, [burst]);

  return { workspaceId, teamId, ownerId, memberId, originUserId, burstId, ...seeded };
}

function rowId(index: number): RowId {
  const id = world.rowIds[index];
  if (id === undefined) throw new Error(`missing seeded row ${index}`);
  return id;
}

function badOptionId(): OptionId {
  return OptionId.parse(newId());
}

beforeAll(async () => {
  world = await seedWorld();
  app = await buildTestApp({
    plugins: [
      {
        plugin: async (a) => {
          await a.register(rateLimitPlugin, {
            buckets: { "db-write": { max: WRITE_BURST_MAX, windowMs: 60_000, keyBy: "user" } },
          });
          await a.register(securityPlugin, { appOrigin: APP_ORIGIN, webMode: "off", nodeEnv: "test", scriptHashes: [], hmr: null });
          await a.register(ctxPlugin, { auth, newId });
          await a.register(rowsPlugin, { rows: rowsTest.service, access: rowsTest.access });
        },
      },
    ],
  });
});

afterAll(async () => {
  await app.close();
  await closeTestDb();
});

describe("rows HTTP routes", () => {
  it("passes strict expectRoutesDocumented", () => {
    expectRoutesDocumented(app, "/api/v1/workspaces", { strict: true });
  });

  it("GET /collections/:id/rows: 200 page, ids subset, 400 limit/invalid id, 404 unknown, private team hidden", async () => {
    const ok = await app.inject({ method: "GET", url: url(`/collections/${world.collectionId}/rows`), headers: asOwner() });
    expect(ok.statusCode).toBe(200);
    const page = RowsPage.parse(ok.json());
    expect(page.rows).toHaveLength(4);
    expect(page.nextCursor).toBeNull();

    const subset = await app.inject({
      method: "GET",
      url: url(`/collections/${world.collectionId}/rows?ids=${rowId(0)}`),
      headers: asOwner(),
    });
    expect(RowsPage.parse(subset.json()).rows.map((r) => r.id)).toEqual([rowId(0)]);

    const tooMany = await app.inject({ method: "GET", url: url(`/collections/${world.collectionId}/rows?limit=1001`), headers: asOwner() });
    expect(tooMany.statusCode).toBe(400);
    expect(ApiError.parse(tooMany.json()).error.code).toBe("VALIDATION_FAILED");

    const badId = await app.inject({ method: "GET", url: url("/collections/not-a-uuid/rows"), headers: asOwner() });
    expect(badId.statusCode).toBe(400);
    expect(ApiError.parse(badId.json()).error.code).toBe("VALIDATION_FAILED");

    const missing = await app.inject({ method: "GET", url: url(`/collections/${newId()}/rows`), headers: asOwner() });
    expect(missing.statusCode).toBe(404);
    expect(ApiError.parse(missing.json()).error.code).toBe("NOT_FOUND");

    const hidden = await app.inject({
      method: "GET",
      url: url(`/collections/${world.privateCollectionId}/rows`),
      headers: asMember(),
    });
    expect(hidden.statusCode).toBe(404);
    expect(ApiError.parse(hidden.json()).error.code).toBe("NOT_FOUND");
  });

  it("POST /collections/:id/rows: 201 happy, 400 invalid value/anchor, 403 origin, 404 private/unknown", async () => {
    const ok = await app.inject({
      method: "POST",
      url: url(`/collections/${world.collectionId}/rows`),
      headers: headersFor(world.memberId, MEMBER_COOKIE, { origin: APP_ORIGIN, "content-type": "application/json" }),
      payload: { props: { [world.titleId]: [{ text: "HTTP row" }], [world.statusId]: world.optTodo } },
    });
    expect(ok.statusCode).toBe(201);
    expect(CreateRowResponse.parse(ok.json()).row.title).toBe("HTTP row");

    const invalidValue = await app.inject({
      method: "POST",
      url: url(`/collections/${world.collectionId}/rows`),
      headers: headersFor(world.memberId, MEMBER_COOKIE, { origin: APP_ORIGIN, "content-type": "application/json" }),
      payload: { props: { [world.statusId]: badOptionId() } },
    });
    expect(invalidValue.statusCode).toBe(400);
    expect(ApiError.parse(invalidValue.json()).error.code).toBe("VALIDATION_FAILED");

    const badAnchor = await app.inject({
      method: "POST",
      url: url(`/collections/${world.collectionId}/rows`),
      headers: headersFor(world.memberId, MEMBER_COOKIE, { origin: APP_ORIGIN, "content-type": "application/json" }),
      payload: { afterRowId: world.privateRowId },
    });
    expect(badAnchor.statusCode).toBe(400);
    expect(ApiError.parse(badAnchor.json()).error.code).toBe("VALIDATION_FAILED");

    const noOrigin = await app.inject({
      method: "POST",
      url: url(`/collections/${world.collectionId}/rows`),
      headers: asOriginUser({ "content-type": "application/json" }),
      payload: {},
    });
    expect(noOrigin.statusCode).toBe(403);
    expect(ApiError.parse(noOrigin.json()).error.code).toBe("ORIGIN_REJECTED");

    const privatePost = await app.inject({
      method: "POST",
      url: url(`/collections/${world.privateCollectionId}/rows`),
      headers: asOriginUser({ origin: APP_ORIGIN, "content-type": "application/json" }),
      payload: {},
    });
    expect(privatePost.statusCode).toBe(404);
    expect(ApiError.parse(privatePost.json()).error.code).toBe("NOT_FOUND");

    const unknown = await app.inject({
      method: "POST",
      url: url(`/collections/${newId()}/rows`),
      headers: writeHeaders(),
      payload: {},
    });
    expect(unknown.statusCode).toBe(404);
    expect(ApiError.parse(unknown.json()).error.code).toBe("NOT_FOUND");
  });

  it("PATCH /rows/:id: 200 with overwrote, 400 empty props, 404 ordinary page/unknown row", async () => {
    const ok = await app.inject({
      method: "PATCH",
      url: url(`/rows/${rowId(0)}`),
      headers: writeHeaders({ [IF_MATCH_HEADER]: "1" }),
      payload: { props: { [world.statusId]: world.optDone } },
    });
    expect(ok.statusCode).toBe(200);
    const patched = PatchRowResponse.parse(ok.json());
    expect(patched.version).toBe(2);
    expect(patched.overwrote).toEqual([]);
    expect(patched.row.props[world.statusId]).toBe(world.optDone);

    const empty = await app.inject({
      method: "PATCH",
      url: url(`/rows/${rowId(1)}`),
      headers: writeHeaders(),
      payload: { props: {} },
    });
    expect(empty.statusCode).toBe(400);
    expect(ApiError.parse(empty.json()).error.code).toBe("VALIDATION_FAILED");

    const notRow = await app.inject({
      method: "PATCH",
      url: url(`/rows/${world.plainPageId}`),
      headers: writeHeaders(),
      payload: { props: { [world.titleId]: [{ text: "x" }] } },
    });
    expect(notRow.statusCode).toBe(404);
    expect(ApiError.parse(notRow.json()).error.code).toBe("NOT_FOUND");

    const unknown = await app.inject({
      method: "PATCH",
      url: url(`/rows/${newId()}`),
      headers: writeHeaders(),
      payload: { props: { [world.titleId]: [{ text: "x" }] } },
    });
    expect(unknown.statusCode).toBe(404);
    expect(ApiError.parse(unknown.json()).error.code).toBe("NOT_FOUND");
  });

  it("PATCH accepts a move alone; POST cannot send importTimes", async () => {
    // Its own user: the lowered write bucket is per user.
    const headers = asOriginUser({ origin: APP_ORIGIN, "content-type": "application/json" });
    const moved = await app.inject({
      method: "PATCH",
      url: url(`/rows/${rowId(2)}`),
      headers,
      payload: { move: { afterRowId: null, beforeRowId: rowId(0) } },
    });
    expect(moved.statusCode).toBe(200);
    const listed = await app.inject({ method: "GET", url: url(`/collections/${world.collectionId}/rows`), headers: asOwner() });
    const order = RowsPage.parse(listed.json()).rows.map((r) => r.id);
    expect(order.indexOf(rowId(2))).toBe(order.indexOf(rowId(0)) - 1);

    const imported = await app.inject({
      method: "POST",
      url: url(`/collections/${world.collectionId}/rows`),
      headers,
      payload: { importTimes: { createdAt: "2020-01-01T00:00:00.000Z", updatedAt: "2020-01-01T00:00:00.000Z" } },
    });
    expect(imported.statusCode).toBe(400);
  });

  it("429 on a db-write burst (bucket lowered for the test)", async () => {
    const target = world.burstRowIds[0];
    if (target === undefined) throw new Error("missing burst row");
    const statuses: number[] = [];
    for (let i = 0; i < WRITE_BURST_MAX + 1; i++) {
      const res = await app.inject({
        method: "PATCH",
        url: url(`/rows/${target}`),
        headers: asBurst({ origin: APP_ORIGIN, "content-type": "application/json" }),
        payload: { props: { [world.statusId]: world.optDone } },
      });
      statuses.push(res.statusCode);
    }
    expect(statuses.slice(0, WRITE_BURST_MAX)).toEqual(Array(WRITE_BURST_MAX).fill(200));
    expect(statuses[WRITE_BURST_MAX]).toBe(429);
  });
});
