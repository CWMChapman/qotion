import {
  API_TOKEN_PATTERN,
  ApiError,
  ApiTokenList,
  CreateApiTokenResponse,
  MUTATION_HEADER,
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
import { createTestWorkspaces, seedWorkspace } from "../test-helpers.ts";
import { apiTokenRoutes, createApiTokenService } from "./public.ts";

const db = getTestDb();
const w = createTestWorkspaces(db);
const service = createApiTokenService({
  db,
  write: w.write,
  access: w.access,
  now: () => FIXED_NOW,
  newId,
});
const auth = createFakeAuth();

const headersFor = (userId: UserId, cookie: string) => ({
  cookie: `tn-fake=${cookie}`,
  "x-tn-account": "0",
  "x-tn-user": userId,
});

describe("api-tokens routes", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildTestApp({
      plugins: [
        {
          plugin: async (a) => {
            await a.register(ctxPlugin, { auth, newId });
            await a.register(apiTokenRoutes({ service, access: w.access }));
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

  describe("createApiToken", () => {
    it("201 shows token once, 400 on 65-char name, 404 on foreign workspace", async () => {
      const owner = await signedIn("owner");
      const outsider = await signedIn("outsider");
      const ws = await seedWorkspace(db, { owner: owner.user });

      const okRes = await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${ws.workspaceId}/api-tokens`,
        headers: owner.headers,
        payload: { name: "CI agent", scope: "read" },
      });
      expect(okRes.statusCode).toBe(201);
      const parsed = CreateApiTokenResponse.parse(okRes.json());
      expect(parsed.token).toMatch(API_TOKEN_PATTERN);
      expect(parsed.info.name).toBe("CI agent");

      const badNameRes = await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${ws.workspaceId}/api-tokens`,
        headers: owner.headers,
        payload: { name: "x".repeat(65), scope: "read" },
      });
      expect(badNameRes.statusCode).toBe(400);
      expect(ApiError.parse(badNameRes.json()).error.code).toBe("VALIDATION_FAILED");

      const foreignRes = await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${ws.workspaceId}/api-tokens`,
        headers: outsider.headers,
        payload: { name: "Nope", scope: "read" },
      });
      expect(foreignRes.statusCode).toBe(404);
      expect(ApiError.parse(foreignRes.json()).error.code).toBe("NOT_FOUND");
    });
  });

  describe("listApiTokens", () => {
    it("200 lists caller tokens and omits raw token and hash", async () => {
      const owner = await signedIn("owner-list");
      const ws = await seedWorkspace(db, { owner: owner.user });

      const created = CreateApiTokenResponse.parse(
        (
          await app.inject({
            method: "POST",
            url: `/api/v1/workspaces/${ws.workspaceId}/api-tokens`,
            headers: owner.headers,
            payload: { name: "Listed", scope: "read_write" },
          })
        ).json(),
      );

      const listRes = await app.inject({
        method: "GET",
        url: `/api/v1/workspaces/${ws.workspaceId}/api-tokens`,
        headers: owner.headers,
      });
      expect(listRes.statusCode).toBe(200);
      const body = ApiTokenList.parse(listRes.json());
      expect(body.items).toHaveLength(1);
      expect(body.items[0]?.id).toBe(created.info.id);
      expect(listRes.body).not.toContain(created.token ?? "x");
      expect(listRes.body).not.toContain("tokenHash");
    });
  });

  describe("revokeApiToken", () => {
    it("204 with X-TN-Mutation-Id header (and idempotent replay), 404 when missing", async () => {
      const owner = await signedIn("owner-revoke");
      const ws = await seedWorkspace(db, { owner: owner.user });

      const created = CreateApiTokenResponse.parse(
        (
          await app.inject({
            method: "POST",
            url: `/api/v1/workspaces/${ws.workspaceId}/api-tokens`,
            headers: owner.headers,
            payload: { name: "To revoke", scope: "read" },
          })
        ).json(),
      );

      const mutId = "revoke-mut-1";
      const delRes = await app.inject({
        method: "DELETE",
        url: `/api/v1/workspaces/${ws.workspaceId}/api-tokens/${created.info.id}`,
        headers: { ...owner.headers, [MUTATION_HEADER]: mutId },
      });
      expect(delRes.statusCode).toBe(204);

      const replayRes = await app.inject({
        method: "DELETE",
        url: `/api/v1/workspaces/${ws.workspaceId}/api-tokens/${created.info.id}`,
        headers: { ...owner.headers, [MUTATION_HEADER]: mutId },
      });
      expect(replayRes.statusCode).toBe(204);

      const secondDel = await app.inject({
        method: "DELETE",
        url: `/api/v1/workspaces/${ws.workspaceId}/api-tokens/${created.info.id}`,
        headers: owner.headers,
      });
      expect(secondDel.statusCode).toBe(404);
    });
  });

  describe("OpenAPI documentation", () => {
    it("documents all 3 api-tokens operations with summary and example", async () => {
      const res = await app.inject({ method: "GET", url: "/api/v1/openapi.json" });
      expect(res.statusCode).toBe(200);
      const spec = res.json() as {
        paths: Record<
          string,
          Record<
            string,
            {
              operationId?: string;
              summary?: string;
              responses?: Record<string, { content?: Record<string, { example?: unknown }> }>;
            }
          >
        >;
      };

      const ops = new Map(
        Object.values(spec.paths)
          .flatMap((m) => Object.values(m))
          .filter((op): op is typeof op & { operationId: string } => op.operationId !== undefined)
          .map((op) => {
            const successResp = op.responses?.["200"] ?? op.responses?.["201"];
            const example = successResp?.content?.["application/json"]?.example;
            return [op.operationId, { summary: op.summary, example }] as const;
          }),
      );

      expect(ops.get("listApiTokens")?.summary).toBeTruthy();
      expect(ops.get("listApiTokens")?.example).toBeDefined();
      expect(ops.get("createApiToken")?.summary).toBeTruthy();
      expect(ops.get("createApiToken")?.example).toBeDefined();
      expect(ops.get("revokeApiToken")?.summary).toBeTruthy();
    });
  });
});
