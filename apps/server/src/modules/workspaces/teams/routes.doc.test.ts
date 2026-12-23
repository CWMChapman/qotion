import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { buildTestApp } from "../../../../test/harness/app.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { createFakeAuth } from "../../../../test/harness/fake-auth.ts";
import { expectRoutesDocumented } from "../../../../test/harness/openapi.ts";
import { ctxPlugin } from "../../../http/ctx.ts";
import { newId } from "../../../ids.ts";
import { createTestWorkspaces } from "../test-helpers.ts";
import { teamsPlugin } from "./routes.ts";
import { createTeamService } from "./service.ts";

const db = getTestDb();
const auth = createFakeAuth();
const w = createTestWorkspaces(db);
const access = w.access;
const service = createTeamService({
  orm: db.orm,
  write: w.write,
  access,
  hooks: w.hooks,
  log: { error: () => undefined },
  newId,
});

const OpenApiSpec = z.object({
  paths: z.record(z.string(), z.record(z.string(), z.unknown())),
});

const OperationSpec = z.looseObject({
  operationId: z.string(),
  summary: z.string(),
  description: z.string(),
  tags: z.array(z.string()),
  security: z.array(z.unknown()),
  parameters: z.array(z.looseObject({ name: z.string(), in: z.string() })),
  requestBody: z
    .looseObject({
      content: z.record(z.string(), z.looseObject({ schema: z.unknown() })),
    })
    .optional(),
  responses: z.record(
    z.string(),
    z.looseObject({
      content: z
        .record(
          z.string(),
          z.looseObject({
            schema: z.unknown().optional(),
            example: z.unknown().optional(),
          }),
        )
        .optional(),
    }),
  ),
});

const EXPECTED_OPERATIONS = [
  { method: "get", path: "/api/v1/workspaces/{workspaceId}/teams", operationId: "listWorkspaceTeams", status: "200", hasBody: false },
  { method: "post", path: "/api/v1/workspaces/{workspaceId}/teams", operationId: "createTeam", status: "201", hasBody: true },
  { method: "patch", path: "/api/v1/workspaces/{workspaceId}/teams/{teamId}", operationId: "updateTeam", status: "200", hasBody: true },
  { method: "delete", path: "/api/v1/workspaces/{workspaceId}/teams/{teamId}", operationId: "deleteTeam", status: "204", hasBody: true },
] as const;

describe("teams routes OpenAPI docs", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildTestApp({
      plugins: [
        {
          plugin: async (a) => {
            await a.register(ctxPlugin, { auth, newId });
            await a.register(teamsPlugin, { service, access });
          },
        },
      ],
    });
  });

  afterAll(async () => {
    await app.close();
    await closeTestDb();
  });

  it("all 4 teams routes pass strict expectRoutesDocumented", () => {
    expectRoutesDocumented(app, "/api/v1/workspaces", { strict: true });
  });

  it("served /api/v1/openapi.json documents all 4 teams operations completely", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/openapi.json" });
    expect(res.statusCode).toBe(200);
    const spec = OpenApiSpec.parse(res.json());

    const workspacePaths = Object.entries(spec.paths).filter(([p]) => p.startsWith("/api/v1/workspaces"));
    const operationCount = workspacePaths.reduce(
      (sum, [, item]) => sum + Object.keys(item).filter((k) => ["get", "post", "patch", "put", "delete"].includes(k)).length,
      0,
    );
    expect(operationCount).toBe(EXPECTED_OPERATIONS.length);

    for (const expected of EXPECTED_OPERATIONS) {
      const rawOp = spec.paths[expected.path]?.[expected.method];
      const op = OperationSpec.parse(rawOp);
      expect(op.operationId).toBe(expected.operationId);
      expect(op.summary.length).toBeGreaterThan(0);
      expect(op.description.length).toBeGreaterThan(0);
      expect(op.tags).toEqual(["teams"]);
      expect(op.security.length).toBeGreaterThan(0);

      const headerNames = op.parameters.filter((p) => p.in === "header").map((p) => p.name.toLowerCase());
      expect(headerNames).toEqual(expect.arrayContaining(["x-tn-account", "x-tn-user"]));

      if (expected.hasBody) {
        expect(op.requestBody?.content["application/json"]?.schema).toBeDefined();
      }
      if (expected.status !== "204") {
        expect(op.responses[expected.status]?.content?.["application/json"]?.example).toBeDefined();
      }
      for (const code of ["400", "401", "403", "404", "429", "500"]) {
        expect(op.responses[code]).toBeDefined();
      }
    }
  });
});
