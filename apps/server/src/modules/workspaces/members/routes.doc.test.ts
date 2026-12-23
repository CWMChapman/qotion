import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { buildTestApp } from "../../../../test/harness/app.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { createFakeAuth } from "../../../../test/harness/fake-auth.ts";
import { expectRoutesDocumented } from "../../../../test/harness/openapi.ts";
import { ctxPlugin } from "../../../http/ctx.ts";
import { newId } from "../../../ids.ts";
import { getUsersByIds } from "../../identity/index.ts";
import { createTestWorkspaces } from "../test-helpers.ts";
import { createMemberService, membersPlugin } from "./public.ts";

const Spec = z.looseObject({
  paths: z.record(z.string(), z.record(z.string(), z.unknown())),
  components: z.looseObject({
    schemas: z.record(z.string(), z.looseObject({ examples: z.array(z.unknown()).optional() })),
  }),
});

const OperationSpec = z.looseObject({
  operationId: z.string(),
  summary: z.string(),
  description: z.string(),
  tags: z.array(z.string()),
  security: z.array(z.record(z.string(), z.array(z.string()))),
  parameters: z.array(z.looseObject({ name: z.string(), in: z.string() })).optional(),
  requestBody: z
    .looseObject({
      content: z
        .record(
          z.string(),
          z.looseObject({
            schema: z.looseObject({ $ref: z.string().optional() }).optional(),
            example: z.unknown().optional(),
          }),
        )
        .optional(),
    })
    .optional(),
  responses: z.record(
    z.string(),
    z.looseObject({
      content: z.record(z.string(), z.looseObject({ example: z.unknown().optional() })).optional(),
    }),
  ),
});

const EXPECTED_OPERATIONS = [
  {
    operationId: "listWorkspaceMembers",
    successStatus: "200",
    hasBody: false,
    expectedStatuses: ["200", "400", "401", "403", "404", "429", "500"],
  },
  {
    operationId: "updateWorkspaceMemberRole",
    successStatus: "200",
    hasBody: true,
    expectedStatuses: ["200", "400", "401", "403", "404", "409", "413", "415", "429", "500"],
  },
  {
    operationId: "removeWorkspaceMember",
    successStatus: "204",
    hasBody: false,
    expectedStatuses: ["204", "400", "401", "403", "404", "409", "413", "415", "429", "500"],
  },
] as const;

const db = getTestDb();
const w = createTestWorkspaces(db);
const service = createMemberService({
  orm: db.orm,
  write: w.write,
  newId,
  users: { getUsersByIds: (ids) => getUsersByIds(db, ids) },
  hooks: w.hooks,
  access: w.access,
  log: { error: () => undefined },
});
const auth = createFakeAuth();

function hasBodyExample(
  op: z.infer<typeof OperationSpec>,
  specSchemas: Record<string, { examples?: unknown[] }>,
): boolean {
  const json = op.requestBody?.content?.["application/json"];
  if (json?.example !== undefined) return true;
  const refName = json?.schema?.$ref?.replace("#/components/schemas/", "");
  if (refName === undefined) return false;
  const examples = specSchemas[refName]?.examples;
  return examples !== undefined && examples.length > 0;
}

describe("members route documentation", () => {
  let app: FastifyInstance;
  let specSchemas: Record<string, { examples?: unknown[] }>;
  let workspaceOps: Map<string, z.infer<typeof OperationSpec>>;

  beforeAll(async () => {
    app = await buildTestApp({
      plugins: [
        {
          plugin: async (a) => {
            await a.register(ctxPlugin, { auth, newId });
            await a.register(membersPlugin({ service, access: w.access }));
          },
        },
      ],
    });
    const res = await app.inject({ method: "GET", url: "/api/v1/openapi.json" });
    expect(res.statusCode).toBe(200);
    const spec = Spec.parse(res.json());
    specSchemas = spec.components.schemas;
    workspaceOps = new Map();
    for (const [path, item] of Object.entries(spec.paths)) {
      if (!path.startsWith("/api/v1/workspaces")) continue;
      for (const method of ["get", "post", "put", "patch", "delete"] as const) {
        if (item[method] === undefined) continue;
        const op = OperationSpec.parse(item[method]);
        workspaceOps.set(op.operationId, op);
      }
    }
  });

  afterAll(async () => {
    await app.close();
    await closeTestDb();
  });

  it("satisfies expectRoutesDocumented in strict mode and matches expected route count", () => {
    expectRoutesDocumented(app, "/api/v1/workspaces", { strict: true });
    expect(workspaceOps.size).toBe(EXPECTED_OPERATIONS.length);
  });

  it.each(EXPECTED_OPERATIONS)(
    "$operationId documents summary, description, tag, security, pin headers, errors and examples",
    ({ operationId, successStatus, hasBody, expectedStatuses }) => {
      const op = workspaceOps.get(operationId);
      expect(op).toBeDefined();
      if (op === undefined) return;
      expect(op.summary.length).toBeGreaterThan(0);
      expect(op.description.length).toBeGreaterThanOrEqual(20);
      expect(op.tags).toEqual(["members"]);
      expect(op.security.length).toBeGreaterThan(0);

      const headerNames = (op.parameters ?? []).filter((p) => p.in === "header").map((p) => p.name);
      expect(headerNames).toEqual(expect.arrayContaining(["x-tn-account", "x-tn-user"]));

      for (const status of expectedStatuses) {
        expect(op.responses).toHaveProperty(status);
      }
      if (successStatus !== "204") {
        expect(op.responses[successStatus]?.content?.["application/json"]?.example).toBeDefined();
      }
      if (hasBody) {
        expect(hasBodyExample(op, specSchemas)).toBe(true);
      }
    },
  );
});
