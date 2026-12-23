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
import { createInvitationInbox } from "./inbox-service.ts";
import { createInvitationService, invitationsPlugin } from "./public.ts";

const Spec = z.looseObject({
  paths: z.record(z.string(), z.record(z.string(), z.unknown())),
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
      content: z.record(z.string(), z.looseObject({ schema: z.unknown().optional() })).optional(),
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
    operationId: "createInvitation",
    successStatus: "201",
    hasBody: true,
    expectedStatuses: ["201", "400", "401", "403", "404", "413", "415", "429", "500"],
  },
  {
    operationId: "listInvitations",
    successStatus: "200",
    hasBody: false,
    expectedStatuses: ["200", "400", "401", "403", "404", "429", "500"],
  },
  {
    operationId: "getInvitationLink",
    successStatus: "200",
    hasBody: false,
    expectedStatuses: ["200", "400", "401", "403", "404", "410", "429", "500"],
  },
  {
    operationId: "revokeInvitation",
    successStatus: "204",
    hasBody: false,
    expectedStatuses: ["204", "400", "401", "403", "404", "413", "415", "429", "500"],
  },
  {
    operationId: "previewInvitation",
    successStatus: "200",
    hasBody: true,
    expectedStatuses: ["200", "400", "401", "403", "404", "413", "415", "429", "500"],
  },
  {
    operationId: "acceptInvitation",
    successStatus: "200",
    hasBody: true,
    expectedStatuses: ["200", "400", "401", "403", "404", "410", "413", "415", "429", "500"],
  },
  {
    operationId: "declineInvitationByToken",
    successStatus: "204",
    hasBody: true,
    expectedStatuses: ["204", "400", "401", "403", "404", "410", "413", "415", "429", "500"],
  },
] as const;

const db = getTestDb();
const w = createTestWorkspaces(db);
const service = createInvitationService({
  db,
  write: w.write,
  jobs: w.write.jobs,
  env: { inviteSecret: "test-secret-for-doc-tests-0123456", appUrl: "http://localhost:4346" },
  identity: { getUsersByIds: (conn, ids) => getUsersByIds(conn, ids) },
  access: w.access,
  now: () => new Date(),
  newId,
  log: { info: () => undefined, warn: () => undefined, error: () => undefined },
});
const auth = createFakeAuth();
const inbox = createInvitationInbox({
  db,
  write: w.write,
  identity: { getUsersByIds: (conn, ids) => getUsersByIds(conn, ids) },
  newId,
  now: () => new Date(),
});

describe("invitations route documentation", () => {
  let app: FastifyInstance;
  let opsById: Map<string, z.infer<typeof OperationSpec>>;

  beforeAll(async () => {
    app = await buildTestApp({
      plugins: [
        {
          plugin: async (a) => {
            await a.register(ctxPlugin, { auth, newId });
            await a.register(invitationsPlugin({ service, access: w.access, inbox }));
          },
        },
      ],
    });
    const specRes = await app.inject({ method: "GET", url: "/api/v1/openapi.json" });
    expect(specRes.statusCode).toBe(200);
    const spec = Spec.parse(specRes.json());
    opsById = new Map();
    for (const [path, pathItem] of Object.entries(spec.paths)) {
      if (!path.startsWith("/api/v1/workspaces") && !path.startsWith("/api/v1/invitations")) continue;
      for (const [method, raw] of Object.entries(pathItem)) {
        if (!["get", "post", "patch", "delete", "put"].includes(method)) continue;
        const op = OperationSpec.parse(raw);
        opsById.set(op.operationId, op);
      }
    }
  });

  afterAll(async () => {
    await app.close();
    await closeTestDb();
  });

  it("all invitation routes pass strict OpenAPI documentation checks", async () => {
    await expectRoutesDocumented(app, "/api/v1/workspaces", { strict: true });
    await expectRoutesDocumented(app, "/api/v1/invitations", { strict: true });
    expect(opsById.size).toBe(EXPECTED_OPERATIONS.length);
  });

  it.each(EXPECTED_OPERATIONS)("$operationId documents metadata, headers, errors and examples", (expected) => {
    const op = opsById.get(expected.operationId);
    expect(op).toBeDefined();
    if (op === undefined) return;
    expect(op.summary.length).toBeGreaterThan(0);
    expect(op.description.length).toBeGreaterThanOrEqual(20);
    expect(op.tags).toEqual(["invitations"]);
    expect(op.security.length).toBeGreaterThan(0);
    const headerParams = (op.parameters ?? []).filter((p) => p.in === "header").map((p) => p.name);
    expect(headerParams).toEqual(expect.arrayContaining(["x-tn-account", "x-tn-user"]));
    for (const status of expected.expectedStatuses) {
      expect(op.responses[status]).toBeDefined();
    }
    if (expected.successStatus !== "204") {
      expect(op.responses[expected.successStatus]?.content?.["application/json"]?.example).toBeDefined();
    }
    if (expected.hasBody) {
      expect(op.requestBody?.content?.["application/json"]?.schema).toBeDefined();
    }
  });
});
