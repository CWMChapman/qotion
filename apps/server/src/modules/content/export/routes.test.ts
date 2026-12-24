import { Readable } from "node:stream";
import { ACCOUNT_HEADER, ApiError, USER_HEADER } from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp } from "../../../../test/harness/app.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { createFakeAuth } from "../../../../test/harness/fake-auth.ts";
import { ctxPlugin } from "../../../http/ctx.ts";
import { newId } from "../../../ids.ts";
import { getUsersByIds } from "../../identity/index.ts";
import { createWorkspaceAccess } from "../../workspaces/index.ts";
import { seedPagesWorld } from "../pages/test-helpers.ts";
import { exportRoutes } from "./routes.ts";
import type { ExportArchive, ExportService } from "./service.ts";

// What the archives hold is covered end to end in test/integration/pages-files/export.test.ts.

const db = getTestDb();
const auth = createFakeAuth();
let app: FastifyInstance;
let world: Awaited<ReturnType<typeof seedPagesWorld>>;

const archive = async (): Promise<ExportArchive> => ({ name: "Rødgrød", stream: Readable.from([Buffer.from("PK")]) });
const get = (path: string) =>
  app.inject({ method: "GET", url: `/api/v1/workspaces/${world.workspaceId}${path}`, headers: { cookie: "tn-fake=dev-export", [ACCOUNT_HEADER]: "0", [USER_HEADER]: world.ownerId } });

beforeAll(async () => {
  world = await seedPagesWorld(db);
  auth.addDevice("dev-export", await getUsersByIds(db, [world.ownerId]));
  const exports = { page: archive, workspace: archive } as unknown as ExportService;
  app = await buildTestApp({
    plugins: [
      {
        plugin: async (instance) => {
          await instance.register(ctxPlugin, { auth, newId });
          await instance.register(exportRoutes, { exports, access: createWorkspaceAccess({ orm: db.orm }) });
        },
      },
    ],
  });
});

afterAll(async () => {
  await app.close();
  await closeTestDb();
});

function expectDownload(res: Awaited<ReturnType<typeof get>>): void {
  expect(res.statusCode).toBe(200);
  expect(res.body).toBe("PK");
  expect(res.headers).toMatchObject({ "content-type": "application/zip", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  expect(res.headers["content-disposition"]).toBe("attachment; filename=\"R_dgr_d.zip\"; filename*=UTF-8''R%C3%B8dgr%C3%B8d.zip");
}

describe("exportPage", () => {
  it("answers a ZIP download, and 400 for an id that is not one", async () => {
    expectDownload(await get(`/pages/${newId()}/export`));
    const bad = await get("/pages/nope/export");
    expect(ApiError.parse(bad.json()).error.code).toBe("VALIDATION_FAILED");
  });
});

describe("exportWorkspace", () => {
  it("answers a ZIP download, and asks for an account", async () => {
    expectDownload(await get("/export"));
    const anonymous = await app.inject({ method: "GET", url: `/api/v1/workspaces/${world.workspaceId}/export` });
    expect(anonymous.statusCode).toBeGreaterThanOrEqual(400);
  });
});
