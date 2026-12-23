import { ApiError, UserId, WorkspaceId } from "@tn/core/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { buildTestApp } from "../../../test/harness/app.ts";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import { newId } from "../../ids.ts";
import { createAuth } from "../../infra/auth/instance.ts";
import { seedUser } from "../../modules/identity/test-helpers.ts";
import { createTestWorkspaces, seedWorkspace } from "../../modules/workspaces/test-helpers.ts";
import { seedRoutes, type ResolvedWorkspace } from "./seed.ts";
import { testAuthPlugin } from "./sign-in.ts";

const APP_URL = "http://localhost:4322";
const db = getTestDb();
const w = createTestWorkspaces(db);
afterAll(closeTestDb);

const tag = (): string => newId().replaceAll("-", "").slice(-12);

function makeAuth() {
  return createAuth({
    db,
    appUrl: APP_URL,
    secret: "s".repeat(40),
    isProduction: false,
    google: null,
    signupMode: { kind: "open" },
    newId,
    extraPlugins: [testAuthPlugin()],
    testAuth: true,
  });
}

/** A workspace with a `@test.local` owner, plus a resolver that knows only its slug. */
async function fixture(ownerEmail = `owner-${tag()}@test.local`) {
  const owner = await seedUser(db, { email: ownerEmail, name: "Owner" });
  const seeded = await seedWorkspace(db, { owner });
  const resolved: ResolvedWorkspace = { workspaceId: seeded.workspaceId, owner };
  const resolveWorkspace = async (slug: string) => (slug === seeded.slug ? resolved : null);
  return { owner, seeded, resolveWorkspace };
}

async function buildSeedApp(resolveWorkspace: (slug: string) => Promise<ResolvedWorkspace | null>) {
  const auth = makeAuth();
  return buildTestApp({
    plugins: [
      {
        plugin: seedRoutes,
        opts: { workspaces: w.service, auth, resolveWorkspace },
        prefix: "/api/test",
      },
    ],
  });
}

describe("seedTestMember", () => {
  it("adds the member as the owner, visible via accessFacts, with the owner as activity actor", async () => {
    const { owner, seeded, resolveWorkspace } = await fixture();
    const app = await buildSeedApp(resolveWorkspace);
    try {
      const target = `member-${tag()}@test.local`;
      const res = await app.inject({
        method: "POST",
        url: "/api/test/seed/member",
        payload: { workspaceSlug: seeded.slug, email: target, role: "member" },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json<{ userId: string; workspaceId: string }>();
      const userId = UserId.parse(body.userId);
      expect(WorkspaceId.parse(body.workspaceId)).toBe(seeded.workspaceId);

      const facts = await w.access.accessFacts({ userId, workspaceId: seeded.workspaceId });
      expect(facts.membership).toMatchObject({ role: "member" });

      const activity = await db.pool.query<{ actor_id: string; verb: string }>(
        `SELECT actor_id, verb FROM activity WHERE workspace_id = $1 AND verb = 'member.added' AND target_id = $2`,
        [seeded.workspaceId, userId],
      );
      expect(activity.rows).toEqual([{ actor_id: owner.id, verb: "member.added" }]);
    } finally {
      await app.close();
    }
  });

  it("refuses a target that is not @test.local with FORBIDDEN and adds nothing", async () => {
    const { seeded, resolveWorkspace } = await fixture();
    const app = await buildSeedApp(resolveWorkspace);
    try {
      const res = await app.inject({
        method: "POST",
        url: "/api/test/seed/member",
        payload: { workspaceSlug: seeded.slug, email: `outsider-${tag()}@example.test`, role: "member" },
      });

      expect(res.statusCode).toBe(403);
      expect(ApiError.parse(res.json()).error.code).toBe("FORBIDDEN");
      const rows = await db.pool.query<{ n: string }>(
        `SELECT count(*) AS n FROM workspace_members WHERE workspace_id = $1`,
        [seeded.workspaceId],
      );
      expect(rows.rows[0]?.n).toBe("1");
    } finally {
      await app.close();
    }
  });

  it("refuses when the workspace owner is not @test.local with FORBIDDEN", async () => {
    const { seeded, resolveWorkspace } = await fixture(`owner-${tag()}@example.test`);
    const app = await buildSeedApp(resolveWorkspace);
    try {
      const res = await app.inject({
        method: "POST",
        url: "/api/test/seed/member",
        payload: { workspaceSlug: seeded.slug, email: `member-${tag()}@test.local`, role: "member" },
      });

      expect(res.statusCode).toBe(403);
      expect(ApiError.parse(res.json()).error.code).toBe("FORBIDDEN");
    } finally {
      await app.close();
    }
  });

  it("answers NOT_FOUND for an unknown slug", async () => {
    const { resolveWorkspace } = await fixture();
    const app = await buildSeedApp(resolveWorkspace);
    try {
      const res = await app.inject({
        method: "POST",
        url: "/api/test/seed/member",
        payload: { workspaceSlug: `missing-${tag()}`, email: `member-${tag()}@test.local`, role: "member" },
      });

      expect(res.statusCode).toBe(404);
      expect(ApiError.parse(res.json()).error.code).toBe("NOT_FOUND");
    } finally {
      await app.close();
    }
  });

  it("is idempotent: a second call answers the same ids and keeps one membership", async () => {
    const { seeded, resolveWorkspace } = await fixture();
    const app = await buildSeedApp(resolveWorkspace);
    try {
      const payload = { workspaceSlug: seeded.slug, email: `again-${tag()}@test.local`, role: "admin" as const };
      const first = await app.inject({ method: "POST", url: "/api/test/seed/member", payload });
      const second = await app.inject({ method: "POST", url: "/api/test/seed/member", payload });

      expect(first.statusCode).toBe(200);
      expect(second.statusCode).toBe(200);
      expect(second.json()).toEqual(first.json());
      const userId = UserId.parse(first.json<{ userId: string }>().userId);
      const rows = await db.pool.query<{ n: string }>(
        `SELECT count(*) AS n FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`,
        [seeded.workspaceId, userId],
      );
      expect(rows.rows[0]?.n).toBe("1");
    } finally {
      await app.close();
    }
  });
});
