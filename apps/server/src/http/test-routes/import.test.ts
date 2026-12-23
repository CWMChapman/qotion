import { readFile, stat } from "node:fs/promises";
import { z } from "zod";
import { ApiError, TestImportResponse, parseNotionExport, type UserId } from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp } from "../../../test/harness/app.ts";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import { createFakeAuth } from "../../../test/harness/fake-auth.ts";
import { expectRoutesDocumented } from "../../../test/harness/openapi.ts";
import { AppError } from "../../errors.ts";
import { newId } from "../../ids.ts";
import { seedUser } from "../../modules/identity/test-helpers.ts";
import type { ImportService, LoadFixture } from "../../modules/importer/index.ts";
import { createTestWorkspaces, seedMember, seedWorkspace } from "../../modules/workspaces/test-helpers.ts";
import { ctxPlugin } from "../ctx.ts";
import { importTestRoute } from "./import.ts";

const FIXTURE_URL = new URL(
  "../../../../../packages/core/src/contracts/__fixtures__/notion-export/v1.json",
  import.meta.url,
);

const db = getTestDb();
const { service: workspaces, access } = createTestWorkspaces(db);
const auth = createFakeAuth();

const headersFor = (userId: UserId, cookie: string) => ({
  cookie: `tn-fake=${cookie}`,
  "x-tn-account": "0",
  "x-tn-user": userId,
});

const roots: Array<string | undefined> = [];
const loadFixture: LoadFixture = async (opts) => {
  roots.push(opts?.rootDir);
  const raw = await readFile(FIXTURE_URL, "utf8");
  const [first] = z.array(z.unknown()).min(1).parse(JSON.parse(raw));
  return parseNotionExport(first);
};

const importer: ImportService = {
  async run(ctx, input) {
    if (ctx.actor.kind !== "user") throw new AppError("FORBIDDEN");
    const facts = await access.accessFacts({ userId: ctx.actor.userId, workspaceId: ctx.workspaceId });
    if (facts.membership?.role !== "owner" && facts.membership?.role !== "admin") {
      throw new AppError("FORBIDDEN");
    }
    return {
      v: 1,
      source: input.source.source,
      databaseId: input.source.database.id,
      dryRun: input.dryRun,
      collection: { action: "create", collectionId: "col-test-1", pageId: "page-test-1" },
      properties: { created: input.source.properties.length, updated: 0, unchanged: 0, skipped: 0 },
      options: { created: 0, updated: 0, unchanged: 0, skipped: 0 },
      views: { created: input.source.views.length, updated: 0, unchanged: 0, skipped: 0 },
      rows: { created: input.source.rows.length, updated: 0, unchanged: 0, skipped: 0 },
      bodies: { written: Object.keys(input.source.bodies).length, skipped: 0 },
      files: { downloaded: 0, linked: 0, failed: 0 },
      unsupported: [],
      warnings: [],
    };
  },
};

describe("POST /api/test/import", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildTestApp({
      plugins: [
        {
          plugin: async (scope) => {
            await scope.register(ctxPlugin, { auth, newId });
            await scope.register(importTestRoute, { importer, loadFixture, access, workspaces });
          },
          prefix: "/api/test",
        },
      ],
    });
  });

  afterAll(async () => {
    await app.close();
    await closeTestDb();
  });

  async function signedIn(tag: string) {
    const user = await seedUser(db, { email: `${tag}-${newId().slice(-12)}@test.local`, name: tag });
    auth.addDevice(`dev-${user.id}`, [user]);
    return { user, headers: headersFor(user.id, `dev-${user.id}`) };
  }

  it("satisfies expectRoutesDocumented for /api/test/import", () => {
    expectRoutesDocumented(app, "/api/test/import");
  });

  it("returns 200 with TestImportResponse for workspace owner", async () => {
    const owner = await signedIn("owner");
    const seeded = await seedWorkspace(db, { owner: owner.user });

    const res = await app.inject({
      method: "POST",
      url: "/api/test/import",
      headers: owner.headers,
      payload: { workspaceSlug: seeded.slug, dryRun: true },
    });

    expect(res.statusCode).toBe(200);
    const body = TestImportResponse.parse(res.json());
    expect(body.collectionPageId).toBe("page-test-1");
    expect(body.report.dryRun).toBe(true);
    expect(body.report.source).toBe("fixture");
  });

  it("loads the Task List export when asked for it", async () => {
    const owner = await signedIn("tasks");
    const seeded = await seedWorkspace(db, { owner: owner.user });
    roots.length = 0;

    const res = await app.inject({
      method: "POST",
      url: "/api/test/import",
      headers: owner.headers,
      payload: { workspaceSlug: seeded.slug, dryRun: true, fixture: "task-list" },
    });

    expect(res.statusCode).toBe(200);
    expect(roots).toHaveLength(1);
    expect(roots[0]).toMatch(/scripts\/notion-raw\/task-list$/);
    expect((await stat(`${roots[0]}/schema.json`)).isFile()).toBe(true);
  });

  it("returns 400 VALIDATION_FAILED when workspaceSlug is missing", async () => {
    const owner = await signedIn("badreq");
    const res = await app.inject({
      method: "POST",
      url: "/api/test/import",
      headers: owner.headers,
      payload: {},
    });

    expect(res.statusCode).toBe(400);
    expect(ApiError.parse(res.json()).error.code).toBe("VALIDATION_FAILED");
  });

  it("returns 403 FORBIDDEN when caller is a non-admin member", async () => {
    const owner = await signedIn("ws-owner");
    const member = await signedIn("ws-member");
    const seeded = await seedWorkspace(db, { owner: owner.user });
    await seedMember(db, { workspaceId: seeded.workspaceId, userId: member.user.id, role: "member" });

    const res = await app.inject({
      method: "POST",
      url: "/api/test/import",
      headers: member.headers,
      payload: { workspaceSlug: seeded.slug },
    });

    expect(res.statusCode).toBe(403);
    expect(ApiError.parse(res.json()).error.code).toBe("FORBIDDEN");
  });

  it("returns 404 NOT_FOUND when workspaceSlug does not exist", async () => {
    const caller = await signedIn("unknown-ws");
    const res = await app.inject({
      method: "POST",
      url: "/api/test/import",
      headers: caller.headers,
      payload: { workspaceSlug: `no-such-slug-${newId().slice(-8)}` },
    });

    expect(res.statusCode).toBe(404);
    expect(ApiError.parse(res.json()).error.code).toBe("NOT_FOUND");
  });
});
