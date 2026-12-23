import { ApiError, WorkspaceDetail, WorkspacesResponse, type UserId } from "@tn/core/contracts";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp } from "../../../test/harness/app.ts";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import { createFakeAuth } from "../../../test/harness/fake-auth.ts";
import { ctxPlugin } from "../../http/ctx.ts";
import { newId } from "../../ids.ts";
import { seedUser } from "../identity/test-helpers.ts";
import { setLastWorkspaceId } from "./prefs/repo.ts";
import { workspacesRoutes } from "./routes.ts";
import { workspaceMembers, workspaces } from "./tables.ts";
import { createTestWorkspaces, seedMember, seedTeam, seedTeamMember, seedWorkspace } from "./test-helpers.ts";

const db = getTestDb();
const { service, access } = createTestWorkspaces(db);
const auth = createFakeAuth();

const headersFor = (userId: UserId, cookie: string) => ({
  cookie: `tn-fake=${cookie}`,
  "x-tn-account": "0",
  "x-tn-user": userId,
});

describe("workspaces routes", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildTestApp({
      plugins: [
        {
          plugin: async (a) => {
            await a.register(ctxPlugin, { auth, newId });
            await a.register(workspacesRoutes({ service, access }));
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

  describe("listWorkspaces", () => {
    it("lists the account's workspaces, creating the personal one when missing", async () => {
      const { headers } = await signedIn("lister");
      const res = await app.inject({ method: "GET", url: "/api/v1/workspaces", headers });
      expect(res.statusCode).toBe(200);
      const body = WorkspacesResponse.parse(res.json());
      expect(body.workspaces).toHaveLength(1);
      expect(body.workspaces[0]).toMatchObject({ kind: "personal", role: "owner" });
      expect(body.lastWorkspaceId).toBeNull();
    });

    it("returns lastWorkspaceId when user is a member, and null if removed or soft-deleted", async () => {
      const { user, headers } = await signedIn("last-ws");
      const shared = await seedWorkspace(db, { name: "Shared" });
      await seedMember(db, { workspaceId: shared.workspaceId, userId: user.id });
      await setLastWorkspaceId({ orm: db.orm } as Parameters<typeof setLastWorkspaceId>[0], user.id, {
        workspaceId: shared.workspaceId,
        now: new Date(),
      });

      const okRes = await app.inject({ method: "GET", url: "/api/v1/workspaces", headers });
      expect(WorkspacesResponse.parse(okRes.json()).lastWorkspaceId).toBe(shared.workspaceId);

      // Soft-delete the workspace -> lastWorkspaceId becomes null
      await db.orm.update(workspaces).set({ deletedAt: new Date() }).where(eq(workspaces.id, shared.workspaceId));
      const deletedRes = await app.inject({ method: "GET", url: "/api/v1/workspaces", headers });
      expect(WorkspacesResponse.parse(deletedRes.json()).lastWorkspaceId).toBeNull();

      // Restore and remove membership -> lastWorkspaceId is still null
      await db.orm.update(workspaces).set({ deletedAt: null }).where(eq(workspaces.id, shared.workspaceId));
      await db.orm
        .delete(workspaceMembers)
        .where(and(eq(workspaceMembers.workspaceId, shared.workspaceId), eq(workspaceMembers.userId, user.id)));
      const removedRes = await app.inject({ method: "GET", url: "/api/v1/workspaces", headers });
      expect(WorkspacesResponse.parse(removedRes.json()).lastWorkspaceId).toBeNull();
    });

    it("no headers → 400 ACCOUNT_REQUIRED", async () => {
      const res = await app.inject({ method: "GET", url: "/api/v1/workspaces" });
      expect(res.statusCode).toBe(400);
      expect(ApiError.parse(res.json()).error.code).toBe("ACCOUNT_REQUIRED");
    });
  });

  describe("getWorkspace", () => {
    it("a member gets the workspace; a private team they are not in is absent (S2-08)", async () => {
      const seeded = await seedWorkspace(db, { name: "Acme" });
      const member = await signedIn("member");
      await seedMember(db, { workspaceId: seeded.workspaceId, userId: member.user.id });
      const secret = await seedTeam(db, { workspaceId: seeded.workspaceId, name: "Secret", visibility: "private" });
      await seedTeamMember(db, { workspaceId: seeded.workspaceId, teamId: secret, userId: seeded.userId });

      const res = await app.inject({ method: "GET", url: `/api/v1/workspaces/${seeded.workspaceId}`, headers: member.headers });
      expect(res.statusCode).toBe(200);
      const body = WorkspaceDetail.parse(res.json());
      expect(body.workspace).toMatchObject({ id: seeded.workspaceId, name: "Acme", role: "member" });
      expect(body.teams.map((t) => t.name)).toEqual(["General"]);
      expect(body.teams[0]).toMatchObject({ isDefault: true, myRole: "member" });
    });

    it("a team member sees the private team", async () => {
      const seeded = await seedWorkspace(db);
      const owner = await signedIn("owner");
      await seedMember(db, { workspaceId: seeded.workspaceId, userId: owner.user.id, role: "admin" });
      const secret = await seedTeam(db, { workspaceId: seeded.workspaceId, name: "Secret", visibility: "private" });
      await seedTeamMember(db, { workspaceId: seeded.workspaceId, teamId: secret, userId: owner.user.id, role: "owner" });

      const res = await app.inject({ method: "GET", url: `/api/v1/workspaces/${seeded.workspaceId}`, headers: owner.headers });
      const body = WorkspaceDetail.parse(res.json());
      expect(body.teams.map((t) => [t.name, t.myRole])).toEqual([
        ["General", "member"],
        ["Secret", "owner"],
      ]);
    });

    it("a workspace the account is not in → 404 NOT_FOUND ApiError", async () => {
      const seeded = await seedWorkspace(db);
      const outsider = await signedIn("outsider");
      const res = await app.inject({ method: "GET", url: `/api/v1/workspaces/${seeded.workspaceId}`, headers: outsider.headers });
      expect(res.statusCode).toBe(404);
      expect(ApiError.parse(res.json()).error.code).toBe("NOT_FOUND");
    });

    it("a malformed id → 400", async () => {
      const { headers } = await signedIn("badid");
      const res = await app.inject({ method: "GET", url: "/api/v1/workspaces/not-a-uuid", headers });
      expect(res.statusCode).toBe(400);
      expect(ApiError.parse(res.json()).error.code).toBe("VALIDATION_FAILED");
    });
  });
});
