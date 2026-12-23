import {
  ACCOUNT_HEADER,
  ApiError,
  IF_MATCH_HEADER,
  MUTATION_HEADER,
  PropertyResponse,
  PutPropertyResponse,
  USER_HEADER,
  type CollectionId,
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
import { propertiesPlugin } from "./routes.ts";
import { createTestProperties, seedPropertiesWorld } from "./test-helpers.ts";

const APP_ORIGIN = "http://localhost:3000";
const db = getTestDb();
const propsTest = createTestProperties(db);
const auth = createFakeAuth();
let viewReads = 0;

type World = Awaited<ReturnType<typeof seedPropertiesWorld>>;
let app: FastifyInstance;
let world: World;
let collectionId: CollectionId;

const OWNER_COOKIE = "dev-props-owner";

function writeHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    cookie: `tn-fake=${OWNER_COOKIE}`,
    [ACCOUNT_HEADER]: "0",
    [USER_HEADER]: world.ownerId,
    origin: APP_ORIGIN,
    "content-type": "application/json",
    [MUTATION_HEADER]: newId(),
    ...extra,
  };
}

const url = (path: string) => `/api/v1/workspaces/${world.workspaceId}${path}`;

beforeAll(async () => {
  world = await seedPropertiesWorld(db);
  const seeded = await seedCollection(scopedRead(db.orm, world.workspaceId), {
    teamId: world.teamId,
    createdBy: world.ownerId,
    title: "HTTP Props DB",
  });
  collectionId = seeded.collection;
  const [owner] = await getUsersByIds(db, [world.ownerId]);
  if (owner === undefined) throw new Error("seeded owner is missing");
  auth.addDevice(OWNER_COOKIE, [owner]);
  app = await buildTestApp({
    plugins: [
      {
        plugin: async (a) => {
          await a.register(securityPlugin, { appOrigin: APP_ORIGIN, webMode: "off", nodeEnv: "test", scriptHashes: [], hmr: null });
          await a.register(ctxPlugin, { auth, newId });
          await a.register(propertiesPlugin, {
            service: propsTest.service,
            access: propsTest.access,
            // No views here: adding to table views is covered in show.test.ts.
            collections: { get: async () => ((viewReads += 1), { views: [] }) as never },
            views: { update: async () => undefined },
          });
        },
      },
    ],
  });
});

afterAll(async () => {
  await app.close();
  await closeTestDb();
});

describe("properties HTTP routes", () => {
  it("documents every route strictly under /api/v1/workspaces", () => {
    expectRoutesDocumented(app, "/api/v1/workspaces", { strict: true });
  });

  it("POST creates, PUT updates or 409 STALE_VERSION, DELETE soft-deletes with {}", async () => {
    const createRes = await app.inject({
      method: "POST",
      url: url(`/collections/${collectionId}/properties`),
      headers: writeHeaders(),
      payload: { name: "Priority", type: "select" },
    });
    expect(createRes.statusCode).toBe(201);
    const created = PropertyResponse.parse(createRes.json()).property;
    expect(created.def.name).toBe("Priority");

    const staleRes = await app.inject({
      method: "PUT",
      url: url(`/properties/${created.def.id}`),
      headers: writeHeaders({ [IF_MATCH_HEADER]: "99" }),
      payload: { name: "Priority 2", type: "select", config: created.def.config },
    });
    expect(staleRes.statusCode).toBe(409);
    expect(ApiError.parse(staleRes.json()).error.code).toBe("STALE_VERSION");

    const putRes = await app.inject({
      method: "PUT",
      url: url(`/properties/${created.def.id}`),
      headers: writeHeaders({ [IF_MATCH_HEADER]: String(created.version) }),
      payload: { name: "Priority 2", type: "select", config: created.def.config },
    });
    expect(putRes.statusCode).toBe(200);
    const updated = PutPropertyResponse.parse(putRes.json());
    expect(updated.property.def.name).toBe("Priority 2");
    expect(updated.convertedRows).toBe(0);

    const delRes = await app.inject({
      method: "DELETE",
      url: url(`/properties/${created.def.id}`),
      headers: writeHeaders(),
      payload: {},
    });
    expect(delRes.statusCode).toBe(200);
    expect(PropertyResponse.parse(delRes.json()).property.def.id).toBe(created.def.id);
  });

  describe("moveProperty", () => {
    it("POST move returns the property at its new position, 404 for an unknown id, 400 for a bad body", async () => {
      const make = async (name: string) =>
        PropertyResponse.parse(
          (await app.inject({ method: "POST", url: url(`/collections/${collectionId}/properties`), headers: writeHeaders(), payload: { name, type: "text" } })).json(),
        ).property;
      const first = await make("Moves 1");
      const second = await make("Moves 2");
      const res = await app.inject({
        method: "POST",
        url: url(`/properties/${second.def.id}/move`),
        headers: writeHeaders(),
        payload: { afterPropertyId: null },
      });
      expect(res.statusCode).toBe(200);
      const moved = PropertyResponse.parse(res.json()).property;
      expect(moved.version).toBe(second.version + 1);
      expect(moved.position < first.position).toBe(true);

      const missing = await app.inject({ method: "POST", url: url(`/properties/${newId()}/move`), headers: writeHeaders(), payload: { afterPropertyId: null } });
      expect(missing.statusCode).toBe(404);
      const bad = await app.inject({ method: "POST", url: url(`/properties/${second.def.id}/move`), headers: writeHeaders(), payload: { afterPropertyId: null, extra: 1 } });
      expect(bad.statusCode).toBe(400);
    });
  });

  it("a replayed POST returns the property without touching the views again", async () => {
    const request = {
      method: "POST" as const,
      url: url(`/collections/${collectionId}/properties`),
      headers: writeHeaders(),
      payload: { name: "Retried", type: "text" },
    };
    viewReads = 0;
    const first = PropertyResponse.parse((await app.inject(request)).json());
    const retry = PropertyResponse.parse((await app.inject(request)).json());
    expect(retry.property.def.id).toBe(first.property.def.id);
    expect(viewReads).toBe(1);
  });
});
