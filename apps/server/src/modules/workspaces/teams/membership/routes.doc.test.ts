import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp } from "../../../../../test/harness/app.ts";
import { closeTestDb, getTestDb } from "../../../../../test/harness/db.ts";
import { createFakeAuth } from "../../../../../test/harness/fake-auth.ts";
import { expectRoutesDocumented } from "../../../../../test/harness/openapi.ts";
import { ctxPlugin } from "../../../../http/ctx.ts";
import { newId } from "../../../../ids.ts";
import { getUsersByIds } from "../../../identity/index.ts";
import { createTeamGate } from "../../team-gate.ts";
import { createTestWorkspaces } from "../../test-helpers.ts";
import { teamMembershipPlugin } from "./public.ts";
import { createTeamMembershipService } from "./service.ts";

const EXPECTED_OPERATION_IDS = [
  "listTeamMembers",
  "addTeamMember",
  "updateTeamMemberRole",
  "removeTeamMember",
  "joinTeam",
  "listTeamJoinRequests",
  "approveTeamJoinRequest",
  "denyTeamJoinRequest",
] as const;

const db = getTestDb();
const tw = createTestWorkspaces(db);
const service = createTeamMembershipService({
  orm: db.orm,
  write: tw.write,
  gate: createTeamGate(tw.access),
  hooks: tw.hooks,
  users: { getUsersByIds: (ids) => getUsersByIds(db, ids) },
});
const auth = createFakeAuth();

describe("teamMembership routes docs", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildTestApp({
      plugins: [
        {
          plugin: async (a) => {
            await a.register(ctxPlugin, { auth, newId });
            await a.register(teamMembershipPlugin({ service, access: tw.access }));
          },
        },
      ],
    });
  });

  afterAll(async () => {
    await app.close();
    await closeTestDb();
  });

  it("documents all 8 team membership operations strictly in OpenAPI", () => {
    expectRoutesDocumented(app, "/api/v1/workspaces", { strict: true });

    const spec = app.swagger();
    const foundIds: string[] = [];
    for (const pathItem of Object.values(spec.paths ?? {})) {
      if (pathItem === undefined) continue;
      for (const method of ["get", "post", "patch", "delete", "put"] as const) {
        const op = pathItem[method];
        if (op?.operationId !== undefined) foundIds.push(op.operationId);
      }
    }
    expect(foundIds.filter((id) => id !== "getOpenApi").sort()).toEqual([...EXPECTED_OPERATION_IDS].sort());
  });
});
