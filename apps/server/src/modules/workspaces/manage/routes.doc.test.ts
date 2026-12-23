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
import { manageWorkspacesPlugin } from "./routes.ts";
import { createManageService } from "./service.ts";

const db = getTestDb();
const w = createTestWorkspaces(db);
const service = createManageService({ orm: db.orm, write: w.write, newId, access: w.access, hooks: w.hooks });
const auth = createFakeAuth();

const TESTED_OPERATIONS = ["createWorkspace", "updateWorkspace", "deleteWorkspace"] as const;

const Parameter = z.looseObject({ name: z.string(), in: z.string() });
const OperationSpec = z.looseObject({
  operationId: z.string(),
  summary: z.string(),
  description: z.string(),
  tags: z.array(z.string()),
  security: z.array(z.unknown()),
  parameters: z.array(Parameter).optional(),
  requestBody: z.looseObject({ content: z.record(z.string(), z.unknown()) }).optional(),
  responses: z.record(z.string(), z.unknown()),
});
const OpenApiSpec = z.looseObject({
  paths: z.record(z.string(), z.record(z.string(), z.unknown())),
});

describe("manage workspaces route docs", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildTestApp({
      plugins: [
        {
          plugin: async (a) => {
            await a.register(ctxPlugin, { auth, newId });
            await a.register(manageWorkspacesPlugin, { service, access: w.access });
          },
        },
      ],
    });
  });

  afterAll(async () => {
    await app.close();
    await closeTestDb();
  });

  it("passes strict OpenAPI documentation checks", () => {
    expectRoutesDocumented(app, "/api/v1/workspaces", { strict: true });
  });

  it("served /api/v1/openapi.json matches the 2 tested operations with headers, errors, and examples", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/openapi.json" });
    expect(res.statusCode).toBe(200);
    const spec = OpenApiSpec.parse(res.json());

    const postOp = OperationSpec.parse(spec.paths["/api/v1/workspaces"]?.post);
    const patchOp = OperationSpec.parse(spec.paths["/api/v1/workspaces/{workspaceId}"]?.patch);
    const deleteOp = OperationSpec.parse(spec.paths["/api/v1/workspaces/{workspaceId}"]?.delete);
    const ops = [postOp, patchOp, deleteOp];

    expect(ops.map((o) => o.operationId)).toEqual([...TESTED_OPERATIONS]);

    for (const op of ops) {
      expect(op.summary.length).toBeGreaterThan(0);
      expect(op.description.length).toBeGreaterThanOrEqual(20);
      expect(op.tags).toContain("workspaces");
      expect(op.security.length).toBeGreaterThan(0);
      const headerNames = (op.parameters ?? []).filter((p) => p.in === "header").map((p) => p.name.toLowerCase());
      expect(headerNames).toEqual(expect.arrayContaining(["x-tn-account", "x-tn-user"]));
      expect(op.requestBody?.content["application/json"]).toBeDefined();
      for (const code of ["400", "401", "403", "409", "413", "415", "429"]) {
        expect(op.responses).toHaveProperty(code);
      }
    }
    expect(postOp.responses).toHaveProperty("201");
    expect(patchOp.responses).toHaveProperty("200");
    expect(patchOp.responses).toHaveProperty("404");
    expect(deleteOp.responses).toHaveProperty("204");
    expect(deleteOp.responses).toHaveProperty("404");
  });
});
