import crypto from "node:crypto";
import {
  ACCOUNT_HEADER,
  ApiError,
  DEFAULT_THEME,
  IF_MATCH_HEADER,
  LastWorkspaceResponse,
  PrefsResponse,
  USER_HEADER,
  WorkspaceId,
} from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp } from "../../../../test/harness/app.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { createFakeAuth } from "../../../../test/harness/fake-auth.ts";
import { ctxPlugin } from "../../../http/ctx.ts";
import { securityPlugin } from "../../../http/security.ts";
import { createIdGenerator } from "../../../ids.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { seedMember, seedWorkspace } from "../test-helpers.ts";
import { prefsRoutes } from "./routes.ts";
import { createPrefsService } from "./service.ts";

const APP_ORIGIN = "http://localhost:3000";
const db = getTestDb();

describe("prefs routes", () => {
  let app: FastifyInstance;
  let userId: Awaited<ReturnType<typeof seedUser>>["id"];
  const auth = createFakeAuth();

  beforeAll(async () => {
    const suffix = crypto.randomUUID().slice(0, 8);
    const user = await seedUser(db, { email: `prefs-route-${suffix}@test.local`, name: "Prefs User" });
    userId = user.id;
    auth.addDevice("dev-prefs", [user]);

    const service = createPrefsService({ pool: db.pool, orm: db.orm });
    app = await buildTestApp({
      plugins: [
        {
          plugin: async (a) => {
            await a.register(securityPlugin, {
              appOrigin: APP_ORIGIN,
              webMode: "off",
              nodeEnv: "test",
              scriptHashes: [],
              hmr: null,
            });
            await a.register(ctxPlugin, { auth, newId: createIdGenerator() });
            await a.register(prefsRoutes, { service });
          },
        },
      ],
    });
  });

  afterAll(async () => {
    await app.close();
    await closeTestDb();
  });

  function authHeaders(): Record<string, string> {
    return {
      cookie: "tn-fake=dev-prefs",
      [ACCOUNT_HEADER]: "0",
      [USER_HEADER]: userId,
    };
  }

  it("documents the If-Match request header on putPrefs in the OpenAPI spec", () => {
    const spec = app.swagger() as { paths: Record<string, Record<string, { parameters?: Array<{ in: string; name: string }> }>> };
    const parameters = spec.paths["/api/v1/me/prefs"]?.["put"]?.parameters ?? [];
    expect(parameters).toEqual(expect.arrayContaining([expect.objectContaining({ in: "header", name: "if-match" })]));
    expect(parameters).toEqual(expect.arrayContaining([expect.objectContaining({ in: "header", name: "x-tn-account" })]));
  });

  describe("getPrefs", () => {
    it("parses PrefsResponse with defaults and version 0 on first read", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/api/v1/me/prefs",
        headers: authHeaders(),
      });
      expect(res.statusCode).toBe(200);
      expect(PrefsResponse.parse(res.json())).toEqual({ theme: DEFAULT_THEME, version: 0 });
    });

    it("returns 400 ACCOUNT_REQUIRED when pin headers are missing", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/api/v1/me/prefs",
        headers: { cookie: "tn-fake=dev-prefs" },
      });
      expect(res.statusCode).toBe(400);
      expect(ApiError.parse(res.json()).error.code).toBe("ACCOUNT_REQUIRED");
    });
  });

  describe("putPrefs", () => {
    it("round-trips theme preferences and increments version", async () => {
      const nextTheme = { v: 1 as const, mode: "dark" as const, accent: "teal" as const, level: "l2" as const };
      const putRes = await app.inject({
        method: "PUT",
        url: "/api/v1/me/prefs",
        headers: {
          ...authHeaders(),
          origin: APP_ORIGIN,
          "content-type": "application/json",
          [IF_MATCH_HEADER]: "0",
        },
        payload: { theme: nextTheme },
      });
      expect(putRes.statusCode).toBe(200);
      expect(PrefsResponse.parse(putRes.json())).toEqual({ theme: nextTheme, version: 1 });

      const getRes = await app.inject({
        method: "GET",
        url: "/api/v1/me/prefs",
        headers: authHeaders(),
      });
      expect(getRes.statusCode).toBe(200);
      expect(PrefsResponse.parse(getRes.json())).toEqual({ theme: nextTheme, version: 1 });
    });

    it("returns 400 VALIDATION_FAILED for an invalid accent", async () => {
      const res = await app.inject({
        method: "PUT",
        url: "/api/v1/me/prefs",
        headers: {
          ...authHeaders(),
          origin: APP_ORIGIN,
          "content-type": "application/json",
        },
        payload: { theme: { v: 1, mode: "dark", accent: "neon-pink", level: "l1" } },
      });
      expect(res.statusCode).toBe(400);
      expect(ApiError.parse(res.json()).error.code).toBe("VALIDATION_FAILED");
    });

    it("returns 409 STALE_VERSION when If-Match is stale", async () => {
      const res = await app.inject({
        method: "PUT",
        url: "/api/v1/me/prefs",
        headers: {
          ...authHeaders(),
          origin: APP_ORIGIN,
          "content-type": "application/json",
          [IF_MATCH_HEADER]: "0",
        },
        payload: { theme: { v: 1, mode: "light", accent: "blue", level: "l1" } },
      });
      expect(res.statusCode).toBe(409);
      expect(ApiError.parse(res.json()).error.code).toBe("STALE_VERSION");
    });

    it.each(["abc", "-1", "1.5", ""])("returns 400 VALIDATION_FAILED for a malformed If-Match %j", async (value) => {
      const res = await app.inject({
        method: "PUT",
        url: "/api/v1/me/prefs",
        headers: {
          ...authHeaders(),
          origin: APP_ORIGIN,
          "content-type": "application/json",
          [IF_MATCH_HEADER]: value,
        },
        payload: { theme: DEFAULT_THEME },
      });
      expect(res.statusCode).toBe(400);
      expect(ApiError.parse(res.json()).error.code).toBe("VALIDATION_FAILED");
    });

    it("returns 403 ORIGIN_REJECTED for a foreign Origin", async () => {
      const res = await app.inject({
        method: "PUT",
        url: "/api/v1/me/prefs",
        headers: {
          ...authHeaders(),
          origin: "http://evil.example",
          "content-type": "application/json",
        },
        payload: { theme: DEFAULT_THEME },
      });
      expect(res.statusCode).toBe(403);
      expect(ApiError.parse(res.json()).error.code).toBe("ORIGIN_REJECTED");
    });
  });

  describe("putLastWorkspace", () => {
    it("records lastWorkspaceId for a member without disturbing theme version 0", async () => {
      const fresh = await seedUser(db, { email: `lw-${crypto.randomUUID().slice(0, 8)}@test.local`, name: "LW" });
      auth.addDevice(`dev-lw-${fresh.id}`, [fresh]);
      const freshHeaders = { cookie: `tn-fake=dev-lw-${fresh.id}`, [ACCOUNT_HEADER]: "0", [USER_HEADER]: fresh.id };

      const ws = await seedWorkspace(db, { name: "Shared" });
      await seedMember(db, { workspaceId: ws.workspaceId, userId: fresh.id });

      const res = await app.inject({
        method: "PUT",
        url: "/api/v1/me/last-workspace",
        headers: { ...freshHeaders, origin: APP_ORIGIN, "content-type": "application/json" },
        payload: { workspaceId: ws.workspaceId },
      });
      expect(res.statusCode).toBe(200);
      expect(LastWorkspaceResponse.parse(res.json())).toEqual({ workspaceId: ws.workspaceId });

      // Theme version remains 0 so If-Match: 0 still succeeds.
      const themeRes = await app.inject({
        method: "PUT",
        url: "/api/v1/me/prefs",
        headers: { ...freshHeaders, origin: APP_ORIGIN, "content-type": "application/json", [IF_MATCH_HEADER]: "0" },
        payload: { theme: DEFAULT_THEME },
      });
      expect(themeRes.statusCode).toBe(200);
      expect(PrefsResponse.parse(themeRes.json()).version).toBe(1);
    });

    it("returns 404 NOT_FOUND when the user is not a member or workspace does not exist", async () => {
      const other = await seedWorkspace(db, { name: "Secret" });
      const nonMember = await app.inject({
        method: "PUT",
        url: "/api/v1/me/last-workspace",
        headers: { ...authHeaders(), origin: APP_ORIGIN, "content-type": "application/json" },
        payload: { workspaceId: other.workspaceId },
      });
      expect(nonMember.statusCode).toBe(404);
      expect(ApiError.parse(nonMember.json()).error.code).toBe("NOT_FOUND");

      const missing = await app.inject({
        method: "PUT",
        url: "/api/v1/me/last-workspace",
        headers: { ...authHeaders(), origin: APP_ORIGIN, "content-type": "application/json" },
        payload: { workspaceId: WorkspaceId.parse("01950000-0000-7000-8000-999999999999") },
      });
      expect(missing.statusCode).toBe(404);
      expect(ApiError.parse(missing.json()).error.code).toBe("NOT_FOUND");
    });
  });
});
