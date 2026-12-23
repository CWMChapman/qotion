import { ACCOUNT_HEADER, ApiError, ListPageTemplatesResponse, MUTATION_HEADER, PageResponse, USER_HEADER } from "@tn/core/contracts";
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
import { createPagesPort } from "../pages/access.ts";
import { createTestPages, seedPagesWorld } from "../pages/test-helpers.ts";
import { pageTemplatesRoutes } from "./routes.ts";
import { createPageTemplateService } from "./service.ts";

const APP_ORIGIN = "http://localhost:3000";
const COOKIE = "dev-page-templates-owner";
const db = getTestDb();
const { write, access, hooks } = createTestPages(db);
const auth = createFakeAuth();
let app: FastifyInstance;
let world: Awaited<ReturnType<typeof seedPagesWorld>>;

const url = (path = "") => `/api/v1/workspaces/${world.workspaceId}/page-templates${path}`;
const headers = () => ({ cookie: `tn-fake=${COOKIE}`, [ACCOUNT_HEADER]: "0", [USER_HEADER]: world.ownerId });

const apply = (templateId: string, payload: object = {}, mutationId: string = newId()) =>
  app.inject({
    method: "POST",
    url: url(`/${templateId}/pages`),
    headers: { ...headers(), origin: APP_ORIGIN, "content-type": "application/json", [MUTATION_HEADER]: mutationId },
    payload: { teamId: world.teamId, parentPageId: null, afterId: null, ...payload },
  });

beforeAll(async () => {
  world = await seedPagesWorld(db);
  const [owner] = await getUsersByIds(db, [world.ownerId]);
  if (owner === undefined) throw new Error("seeded user is missing");
  auth.addDevice(COOKIE, [owner]);
  const pageTemplates = createPageTemplateService({ write, db, access, pagesPort: createPagesPort(db), now: () => new Date(), newId, hooks });
  app = await buildTestApp({
    plugins: [
      {
        plugin: async (a) => {
          await a.register(securityPlugin, { appOrigin: APP_ORIGIN, webMode: "off", nodeEnv: "test", scriptHashes: [], hmr: null });
          await a.register(ctxPlugin, { auth, newId });
          await a.register(pageTemplatesRoutes, { pageTemplates, access });
        },
      },
    ],
  });
});

afterAll(async () => {
  await app.close();
  await closeTestDb();
});

describe("listPageTemplates", () => {
  it("lists the templates", async () => {
    const res = await app.inject({ method: "GET", url: url("?zone=Asia/Tokyo"), headers: headers() });
    expect(res.statusCode).toBe(200);
    expect(ListPageTemplatesResponse.parse(res.json()).templates.length).toBeGreaterThan(0);
  });

  it("refuses an unknown zone", async () => {
    const res = await app.inject({ method: "GET", url: url("?zone=Mars/Olympus"), headers: headers() });
    expect([res.statusCode, ApiError.parse(res.json()).error.code]).toEqual([400, "VALIDATION_FAILED"]);
  });
});

describe("applyPageTemplate", () => {
  it("creates a page (201) and replays the same mutation id as the same page", async () => {
    const id = newId();
    const first = await apply("habit-tracker", { zone: "Europe/Lisbon" }, id);
    expect(first.statusCode).toBe(201);
    const again = await apply("habit-tracker", { zone: "Europe/Lisbon" }, id);
    expect(PageResponse.parse(again.json()).page.id).toBe(PageResponse.parse(first.json()).page.id);
  });

  it("answers 404 for an unknown template and 400 for a bad zone, id or body", async () => {
    const codeOf = (res: Awaited<ReturnType<typeof apply>>) => [res.statusCode, ApiError.parse(res.json()).error.code];
    expect(codeOf(await apply("no-such-template"))).toEqual([404, "NOT_FOUND"]);
    expect(codeOf(await apply("habit-tracker", { zone: "Mars/Olympus" }))).toEqual([400, "VALIDATION_FAILED"]);
    expect(codeOf(await apply("Not_A_Slug"))).toEqual([400, "VALIDATION_FAILED"]);
    expect(codeOf(await apply("habit-tracker", { extra: true }))).toEqual([400, "VALIDATION_FAILED"]);
  });
});

it("documents both routes", () => {
  expectRoutesDocumented(app, "/api/v1/workspaces");
});
