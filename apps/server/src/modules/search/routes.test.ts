import { ApiError, SearchResponse, SEARCH_Q_MAX, type UserId } from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp } from "../../../test/harness/app.ts";
import { seedPage, seedPageDoc } from "../../../test/harness/content.ts";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import { createFakeAuth } from "../../../test/harness/fake-auth.ts";
import { expectRoutesDocumented } from "../../../test/harness/openapi.ts";
import { searchPages } from "../../../test/harness/search.ts";
import { ctxPlugin } from "../../http/ctx.ts";
import { newId } from "../../ids.ts";
import { seedUser } from "../identity/test-helpers.ts";
import { createWorkspaceAccess } from "../workspaces/index.ts";
import { seedMember, seedTeam, seedTeamMember, seedWorkspace } from "../workspaces/test-helpers.ts";
import { createSearchService } from "./service.ts";
import { searchRoutes } from "./routes.ts";

const db = getTestDb();
const access = createWorkspaceAccess({ orm: db.orm });
const search = createSearchService({ db, access, searchPages });
const auth = createFakeAuth();

const headersFor = (userId: UserId, cookie: string) => ({
  cookie: `tn-fake=${cookie}`,
  "x-tn-account": "0",
  "x-tn-user": userId,
});

describe("searchWorkspace", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildTestApp({
      plugins: [
        {
          plugin: async (a) => {
            await a.register(ctxPlugin, { auth, newId });
            await a.register(searchRoutes, { search, access });
          },
        },
      ],
    });
  });

  afterAll(async () => {
    await app.close();
    await closeTestDb();
  });

  async function signedIn(tag: string) {
    const user = await seedUser(db, { email: `${tag}-${newId().slice(-12)}@example.test`, name: tag });
    auth.addDevice(`dev-${user.id}`, [user]);
    return { user, headers: headersFor(user.id, `dev-${user.id}`) };
  }

  it("returns a hit with a body snippet", async () => {
    const owner = await signedIn("snippet-owner");
    const ws = await seedWorkspace(db, { owner: owner.user });
    const pageId = await seedPage(db.orm, {
      workspaceId: ws.workspaceId,
      teamId: ws.teamId,
      createdBy: ws.userId,
      title: "Launch plan",
    });
    await seedPageDoc(db.orm, { pageId, bodyText: "the launch checklist for the quarter" });

    const res = await app.inject({
      method: "GET",
      url: `/api/v1/workspaces/${ws.workspaceId}/search?q=launch`,
      headers: owner.headers,
    });
    expect(res.statusCode).toBe(200);
    const body = SearchResponse.parse(res.json());
    const hit = body.hits.find((h) => h.pageId === pageId);
    expect(hit).toBeDefined();
    expect(hit?.snippet).toContain("checklist");
  });

  it("a query over 200 characters is rejected with 400 ApiError", async () => {
    const owner = await signedIn("long-q");
    const ws = await seedWorkspace(db, { owner: owner.user });
    const q = "a".repeat(SEARCH_Q_MAX + 1);
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/workspaces/${ws.workspaceId}/search?q=${q}`,
      headers: owner.headers,
    });
    expect(res.statusCode).toBe(400);
    expect(ApiError.parse(res.json()).error.code).toBe("VALIDATION_FAILED");
  });

  it("a page in a private team the caller is not in is absent", async () => {
    const owner = await signedIn("private-owner");
    const ws = await seedWorkspace(db, { owner: owner.user });
    const outsider = await signedIn("private-outsider");
    await seedMember(db, { workspaceId: ws.workspaceId, userId: outsider.user.id });
    const secret = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Secret", visibility: "private" });
    await seedTeamMember(db, { workspaceId: ws.workspaceId, teamId: secret, userId: ws.userId, role: "owner" });
    const secretPage = await seedPage(db.orm, {
      workspaceId: ws.workspaceId,
      teamId: secret,
      createdBy: ws.userId,
      title: "Secret roadmap",
    });
    const openPage = await seedPage(db.orm, {
      workspaceId: ws.workspaceId,
      teamId: ws.teamId,
      createdBy: ws.userId,
      title: "Public roadmap",
    });

    const res = await app.inject({
      method: "GET",
      url: `/api/v1/workspaces/${ws.workspaceId}/search?q=roadmap`,
      headers: outsider.headers,
    });
    expect(res.statusCode).toBe(200);
    const ids = SearchResponse.parse(res.json()).hits.map((h) => h.pageId);
    expect(ids).toContain(openPage);
    expect(ids).not.toContain(secretPage);
  });

  it("every searchWorkspace route is documented", () => {
    expectRoutesDocumented(app, "/api/v1/workspaces");
  });
});
