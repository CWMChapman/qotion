import {
  ApiError,
  MUTATION_HEADER,
  McpConnection,
  McpGrantList,
  OAuthConsentInfo,
  OAuthConsentResponse,
  type UserId,
} from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp } from "../../../../test/harness/app.ts";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { createFakeAuth } from "../../../../test/harness/fake-auth.ts";
import { ctxPlugin } from "../../../http/ctx.ts";
import { newId } from "../../../ids.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { createWorkspaceAccess } from "../access.ts";
import { seedWorkspace } from "../test-helpers.ts";
import type { OAuthOps } from "./oauth-ops.ts";
import { grantRoutes } from "./routes.ts";
import { createGrantService } from "./service.ts";

const db = getTestDb();
const access = createWorkspaceAccess({ orm: db.orm });
const auth = createFakeAuth();

const fakeOAuth: OAuthOps = {
  async validateQuery(oauthQuery) {
    if (oauthQuery === "invalid") return null;
    return { clientId: "dyn_client_1", clientName: "Claude Desktop", redirectUri: "https://claude.ai/oauth/cb" };
  },
  async acceptConsent(input) {
    return {
      redirectUri: input.accept
        ? "https://claude.ai/oauth/cb?code=auth_code_1&state=s1"
        : "https://claude.ai/oauth/cb?error=access_denied&state=s1",
    };
  },
  async revokeTokens() {},
  async clientNames(clientIds) {
    return new Map(clientIds.map((id) => [id, "Claude Desktop"]));
  },
};

const service = createGrantService({ db, oauth: fakeOAuth, access, now: () => FIXED_NOW, newId });

const headersFor = (userId: UserId, cookie: string) => ({
  cookie: `tn-fake=${cookie}`,
  "x-tn-account": "0",
  "x-tn-user": userId,
});

describe("grants routes", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildTestApp({
      plugins: [
        {
          plugin: async (a) => {
            await a.register(ctxPlugin, { auth, newId });
            await a.register(grantRoutes({ service }));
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
    const user = await seedUser(db, { email: `${tag}-${newId().slice(-10)}@example.test`, name: tag });
    auth.addDevice(`dev-${user.id}`, [user]);
    return { user, headers: headersFor(user.id, `dev-${user.id}`) };
  }

  async function openApiOperation(pathKey: string, method: string) {
    const res = await app.inject({ method: "GET", url: "/api/v1/openapi.json" });
    expect(res.statusCode, res.body).toBe(200);
    const spec = res.json() as {
      paths: Record<string, Record<string, { operationId?: string; summary?: string; responses?: Record<string, unknown> }>>;
    };
    return spec.paths[pathKey]?.[method];
  }

  describe("getOAuthConsentInfo", () => {
    it("returns client name and redirect host from query", async () => {
      const { headers } = await signedIn("ci1");
      const res = await app.inject({ method: "GET", url: "/api/v1/oauth/consent-info?oauthQuery=valid", headers });
      expect(res.statusCode).toBe(200);
      expect(OAuthConsentInfo.parse(res.json())).toEqual({
        clientId: "dyn_client_1",
        name: "Claude Desktop",
        redirectHost: "claude.ai",
      });
    });

    it("invalid query -> 400 VALIDATION_FAILED; missing X-TN-Account -> 400 ACCOUNT_REQUIRED", async () => {
      const { headers } = await signedIn("ci2");
      const bad = await app.inject({ method: "GET", url: "/api/v1/oauth/consent-info?oauthQuery=invalid", headers });
      expect(bad.statusCode).toBe(400);
      expect(ApiError.parse(bad.json()).error.code).toBe("VALIDATION_FAILED");

      const noPin = await app.inject({ method: "GET", url: "/api/v1/oauth/consent-info?oauthQuery=valid" });
      expect(noPin.statusCode).toBe(400);
      expect(ApiError.parse(noPin.json()).error.code).toBe("ACCOUNT_REQUIRED");
    });

    it("is documented in OpenAPI with summary and example", async () => {
      const op = await openApiOperation("/api/v1/oauth/consent-info", "get");
      expect(op?.operationId).toBe("getOAuthConsentInfo");
      expect(op?.summary).toBeTruthy();
      expect(op?.responses?.["200"]).toBeDefined();
    });
  });

  describe("submitOAuthConsent", () => {
    it("accept: true grants access and returns redirectUri; accept: false returns denial redirect", async () => {
      const { user, headers } = await signedIn("sc1");
      const ws = await seedWorkspace(db, { owner: user });

      const accepted = await app.inject({
        method: "POST",
        url: "/api/v1/oauth/consents",
        headers,
        payload: { workspaceIds: [ws.workspaceId], oauthQuery: "valid", accept: true },
      });
      expect(accepted.statusCode).toBe(200);
      expect(OAuthConsentResponse.parse(accepted.json()).redirectUri).toContain("code=auth_code_1");

      const denied = await app.inject({
        method: "POST",
        url: "/api/v1/oauth/consents",
        headers,
        payload: { workspaceIds: [ws.workspaceId], oauthQuery: "valid", accept: false },
      });
      expect(denied.statusCode).toBe(200);
      expect(OAuthConsentResponse.parse(denied.json()).redirectUri).toContain("error=access_denied");
    });

    it("mismatched active user -> 409 ACCOUNT_MISMATCH; non-member -> 403 FORBIDDEN", async () => {
      const a = await signedIn("sc2a");
      const b = await signedIn("sc2b");
      const ws = await seedWorkspace(db, { owner: a.user });

      const mismatch = await app.inject({
        method: "POST",
        url: "/api/v1/oauth/consents",
        headers: { ...a.headers, "x-tn-user": b.user.id },
        payload: { workspaceIds: [ws.workspaceId], oauthQuery: "valid", accept: true },
      });
      expect(mismatch.statusCode).toBe(409);
      expect(ApiError.parse(mismatch.json()).error.code).toBe("ACCOUNT_MISMATCH");

      const forbidden = await app.inject({
        method: "POST",
        url: "/api/v1/oauth/consents",
        headers: b.headers,
        payload: { workspaceIds: [ws.workspaceId], oauthQuery: "valid", accept: true },
      });
      expect(forbidden.statusCode).toBe(403);
      expect(ApiError.parse(forbidden.json()).error.code).toBe("FORBIDDEN");
    });

    it("is documented in OpenAPI with summary and example", async () => {
      const op = await openApiOperation("/api/v1/oauth/consents", "post");
      expect(op?.operationId).toBe("submitOAuthConsent");
      expect(op?.summary).toBeTruthy();
      expect(op?.responses?.["200"]).toBeDefined();
    });
  });

  describe("listMcpGrants", () => {
    it("lists active connections for the signed-in user", async () => {
      const { user, headers } = await signedIn("lg1");
      const ws = await seedWorkspace(db, { owner: user, name: "Design" });
      await app.inject({
        method: "POST",
        url: "/api/v1/oauth/consents",
        headers,
        payload: { workspaceIds: [ws.workspaceId], oauthQuery: "valid", accept: true },
      });

      const res = await app.inject({ method: "GET", url: "/api/v1/me/mcp-grants", headers });
      expect(res.statusCode).toBe(200);
      const body = McpGrantList.parse(res.json());
      expect(body.items).toHaveLength(1);
      expect(body.items[0]?.clientName).toBe("Claude Desktop");
      expect(body.items[0]?.workspaces).toEqual([{ id: ws.workspaceId, name: "Design" }]);
    });

    it("is documented in OpenAPI with summary and example", async () => {
      const op = await openApiOperation("/api/v1/me/mcp-grants", "get");
      expect(op?.operationId).toBe("listMcpGrants");
      expect(op?.summary).toBeTruthy();
      expect(op?.responses?.["200"]).toBeDefined();
    });
  });

  describe("revokeMcpGrant", () => {
    it("DELETE with X-TN-Mutation-Id header returns 204 and unknown consentId returns 404", async () => {
      const { user, headers } = await signedIn("rg1");
      const ws = await seedWorkspace(db, { owner: user });
      await app.inject({
        method: "POST",
        url: "/api/v1/oauth/consents",
        headers,
        payload: { workspaceIds: [ws.workspaceId], oauthQuery: "valid", accept: true },
      });
      const listRes = await app.inject({ method: "GET", url: "/api/v1/me/mcp-grants", headers });
      const consentId = McpGrantList.parse(listRes.json()).items[0]!.consentId;

      const del = await app.inject({
        method: "DELETE",
        url: `/api/v1/me/mcp-grants/${consentId}`,
        headers: { ...headers, [MUTATION_HEADER]: newId() },
      });
      expect(del.statusCode).toBe(204);

      const missing = await app.inject({
        method: "DELETE",
        url: `/api/v1/me/mcp-grants/${newId()}`,
        headers,
      });
      expect(missing.statusCode).toBe(404);
      expect(ApiError.parse(missing.json()).error.code).toBe("NOT_FOUND");
    });

    it("is documented in OpenAPI with summary and example", async () => {
      const op = await openApiOperation("/api/v1/me/mcp-grants/{consentId}", "delete");
      expect(op?.operationId).toBe("revokeMcpGrant");
      expect(op?.summary).toBeTruthy();
      expect(op?.responses?.["204"]).toBeDefined();
    });
  });

  describe("updateMcpGrant", () => {
    it("PUT replaces the connection's workspaces and keeps the consent id; unknown consentId is 404", async () => {
      const { user, headers } = await signedIn("ug1");
      const wsA = await seedWorkspace(db, { owner: user, name: "Alpha" });
      const wsB = await seedWorkspace(db, { owner: user, name: "Beta" });
      await app.inject({
        method: "POST",
        url: "/api/v1/oauth/consents",
        headers,
        payload: { workspaceIds: [wsA.workspaceId], oauthQuery: "valid", accept: true },
      });
      const listRes = await app.inject({ method: "GET", url: "/api/v1/me/mcp-grants", headers });
      const consentId = McpGrantList.parse(listRes.json()).items[0]!.consentId;

      const put = await app.inject({
        method: "PUT",
        url: `/api/v1/me/mcp-grants/${consentId}`,
        headers: { ...headers, [MUTATION_HEADER]: newId() },
        payload: { workspaceIds: [wsA.workspaceId, wsB.workspaceId] },
      });
      expect(put.statusCode).toBe(200);
      expect(McpConnection.parse(put.json())).toMatchObject({
        consentId,
        clientId: "dyn_client_1",
        workspaces: [
          { id: wsA.workspaceId, name: "Alpha" },
          { id: wsB.workspaceId, name: "Beta" },
        ],
      });

      const missing = await app.inject({
        method: "PUT",
        url: `/api/v1/me/mcp-grants/${newId()}`,
        headers: { ...headers, [MUTATION_HEADER]: newId() },
        payload: { workspaceIds: [wsA.workspaceId] },
      });
      expect(missing.statusCode).toBe(404);
      expect(ApiError.parse(missing.json()).error.code).toBe("NOT_FOUND");
    });

    it("is documented in OpenAPI with summary and example", async () => {
      const op = await openApiOperation("/api/v1/me/mcp-grants/{consentId}", "put");
      expect(op?.operationId).toBe("updateMcpGrant");
      expect(op?.summary).toBeTruthy();
      expect(op?.responses?.["200"]).toBeDefined();
    });
  });

  describe("active session guard (fail closed)", () => {
    const apps: FastifyInstance[] = [];
    afterAll(async () => {
      for (const a of apps) await a.close();
    });

    async function appWith(activeSessionUser: (h: Headers) => Promise<UserId | null>): Promise<FastifyInstance> {
      const a = await buildTestApp({
        plugins: [
          {
            plugin: async (inner) => {
              await inner.register(ctxPlugin, { auth, newId });
              await inner.register(grantRoutes({ service, activeSessionUser }));
            },
          },
        ],
      });
      apps.push(a);
      return a;
    }

    async function submit(a: FastifyInstance, tag: string) {
      const user = await seedUser(db, { email: `${tag}-${newId().slice(-10)}@example.test`, name: tag });
      auth.addDevice(`dev-${user.id}`, [user]);
      const ws = await seedWorkspace(db, { owner: user });
      const res = await a.inject({
        method: "POST",
        url: "/api/v1/oauth/consents",
        headers: headersFor(user.id, `dev-${user.id}`),
        payload: { workspaceIds: [ws.workspaceId], oauthQuery: "valid", accept: true },
      });
      const rows = await db.pool.query(`SELECT 1 FROM mcp_grants WHERE user_id = $1`, [user.id]);
      return { res, user, grantRows: rows.rowCount };
    }

    it("null active user -> 409 ACCOUNT_MISMATCH and no grant rows", async () => {
      const a = await appWith(async () => null);
      const { res, grantRows } = await submit(a, "fc1");
      expect(res.statusCode).toBe(409);
      expect(ApiError.parse(res.json()).error.code).toBe("ACCOUNT_MISMATCH");
      expect(grantRows).toBe(0);
    });

    it("another active user -> 409 ACCOUNT_MISMATCH and no grant rows", async () => {
      const other = (await seedUser(db, { email: `fc-other-${newId().slice(-10)}@example.test`, name: "o" })).id;
      const a = await appWith(async () => other);
      const { res, grantRows } = await submit(a, "fc2");
      expect(res.statusCode).toBe(409);
      expect(grantRows).toBe(0);
    });

    it("matching active user -> 200 and grants written", async () => {
      let seen: UserId | null = null;
      const a = await appWith(async () => seen);
      const user = await seedUser(db, { email: `fc3-${newId().slice(-10)}@example.test`, name: "fc3" });
      seen = user.id;
      auth.addDevice(`dev-${user.id}`, [user]);
      const ws = await seedWorkspace(db, { owner: user });
      const res = await a.inject({
        method: "POST",
        url: "/api/v1/oauth/consents",
        headers: headersFor(user.id, `dev-${user.id}`),
        payload: { workspaceIds: [ws.workspaceId], oauthQuery: "valid", accept: true },
      });
      expect(res.statusCode).toBe(200);
      const rows = await db.pool.query(`SELECT 1 FROM mcp_grants WHERE user_id = $1`, [user.id]);
      expect(rows.rowCount).toBe(1);
    });
  });
});
