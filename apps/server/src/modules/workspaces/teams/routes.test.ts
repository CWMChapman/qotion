import { ApiError, ListTeamsResponse, TeamResponse, type UserId } from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp } from "../../../../test/harness/app.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { createFakeAuth } from "../../../../test/harness/fake-auth.ts";
import { ctxPlugin } from "../../../http/ctx.ts";
import { newId } from "../../../ids.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { createTestWorkspaces, seedMember, seedTeam, seedTeamMember, seedWorkspace } from "../test-helpers.ts";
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

const headersFor = (userId: UserId, cookie: string) => ({
  cookie: `tn-fake=${cookie}`,
  "x-tn-account": "0",
  "x-tn-user": userId,
});

describe("teams routes", () => {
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

  async function signedIn(tag: string) {
    const user = await seedUser(db, { email: `${tag}-${newId().slice(-12)}@example.test`, name: tag });
    auth.addDevice(`dev-${user.id}`, [user]);
    return { user, headers: headersFor(user.id, `dev-${user.id}`) };
  }

  describe("listWorkspaceTeams", () => {
    it("lists readable teams and hides private teams from non-members", async () => {
      const owner = await signedIn("owner");
      const ws = await seedWorkspace(db, { owner: owner.user });
      const member = await signedIn("member");
      await seedMember(db, { workspaceId: ws.workspaceId, userId: member.user.id, role: "member" });

      const privId = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Secret", visibility: "private" });
      await seedTeamMember(db, { workspaceId: ws.workspaceId, teamId: privId, userId: owner.user.id, role: "owner" });

      const res = await app.inject({
        method: "GET",
        url: `/api/v1/workspaces/${ws.workspaceId}/teams`,
        headers: member.headers,
      });
      expect(res.statusCode).toBe(200);
      const body = ListTeamsResponse.parse(res.json());
      expect(body.teams.map((t) => t.name)).toEqual(["General"]);
    });

    it("foreign workspaceId → 404 ApiError", async () => {
      const ws = await seedWorkspace(db);
      const outsider = await signedIn("outsider");
      const res = await app.inject({
        method: "GET",
        url: `/api/v1/workspaces/${ws.workspaceId}/teams`,
        headers: outsider.headers,
      });
      expect(res.statusCode).toBe(404);
      expect(ApiError.parse(res.json()).error.code).toBe("NOT_FOUND");
    });
  });

  describe("createTeam", () => {
    it("creates a teamspace with 201 and validates body", async () => {
      const owner = await signedIn("creator");
      const ws = await seedWorkspace(db, { owner: owner.user });

      const res = await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${ws.workspaceId}/teams`,
        headers: owner.headers,
        payload: { name: "Engineering", icon: "⚙️", visibility: "open" },
      });
      expect(res.statusCode).toBe(201);
      const body = TeamResponse.parse(res.json());
      expect(body.team).toMatchObject({
        name: "Engineering",
        icon: "⚙️",
        visibility: "open",
        memberCount: 1,
        myRole: "owner",
      });

      const bad = await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${ws.workspaceId}/teams`,
        headers: owner.headers,
        payload: { name: "", visibility: "open" },
      });
      expect(bad.statusCode).toBe(400);
      expect(ApiError.parse(bad.json()).error.code).toBe("VALIDATION_FAILED");
    });

    it("foreign workspaceId → 404 ApiError", async () => {
      const ws = await seedWorkspace(db);
      const outsider = await signedIn("outsider-create");
      const res = await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${ws.workspaceId}/teams`,
        headers: outsider.headers,
        payload: { name: "Nope", visibility: "open" },
      });
      expect(res.statusCode).toBe(404);
      expect(ApiError.parse(res.json()).error.code).toBe("NOT_FOUND");
    });
  });

  describe("updateTeam", () => {
    it("updates teamspace and returns 403 for non-owner member", async () => {
      const owner = await signedIn("up-owner");
      const ws = await seedWorkspace(db, { owner: owner.user });
      const member = await signedIn("up-member");
      await seedMember(db, { workspaceId: ws.workspaceId, userId: member.user.id, role: "member" });

      const teamId = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Product", visibility: "open" });
      await seedTeamMember(db, { workspaceId: ws.workspaceId, teamId, userId: owner.user.id, role: "owner" });

      const forbidden = await app.inject({
        method: "PATCH",
        url: `/api/v1/workspaces/${ws.workspaceId}/teams/${teamId}`,
        headers: member.headers,
        payload: { name: "Hacked" },
      });
      expect(forbidden.statusCode).toBe(403);
      expect(ApiError.parse(forbidden.json()).error.code).toBe("FORBIDDEN");

      const ok = await app.inject({
        method: "PATCH",
        url: `/api/v1/workspaces/${ws.workspaceId}/teams/${teamId}`,
        headers: owner.headers,
        payload: { name: "Product Core", visibility: "closed" },
      });
      expect(ok.statusCode).toBe(200);
      expect(TeamResponse.parse(ok.json()).team).toMatchObject({
        id: teamId,
        name: "Product Core",
        visibility: "closed",
      });
    });

    it("IDOR: B's teamId under A's path → 404 and no change; foreign workspaceId → 404", async () => {
      const alice = await signedIn("alice");
      const wsA = await seedWorkspace(db, { owner: alice.user });
      const wsB = await seedWorkspace(db);
      const teamB = await seedTeam(db, { workspaceId: wsB.workspaceId, name: "B-Team", visibility: "open" });

      const idor = await app.inject({
        method: "PATCH",
        url: `/api/v1/workspaces/${wsA.workspaceId}/teams/${teamB}`,
        headers: alice.headers,
        payload: { name: "Tampered" },
      });
      expect(idor.statusCode).toBe(404);
      expect(ApiError.parse(idor.json()).error.code).toBe("NOT_FOUND");

      const row = await db.pool.query<{ name: string }>(`SELECT name FROM teams WHERE id = $1`, [teamB]);
      expect(row.rows).toEqual([{ name: "B-Team" }]);

      const foreign = await app.inject({
        method: "PATCH",
        url: `/api/v1/workspaces/${wsB.workspaceId}/teams/${teamB}`,
        headers: alice.headers,
        payload: { name: "Tampered" },
      });
      expect(foreign.statusCode).toBe(404);
      expect(ApiError.parse(foreign.json()).error.code).toBe("NOT_FOUND");
    });
  });

  describe("deleteTeam", () => {
    it("204 deletes an empty teamspace", async () => {
      const owner = await signedIn("del-owner");
      const ws = await seedWorkspace(db, { owner: owner.user });
      const teamId = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Gone", visibility: "open" });
      await seedTeamMember(db, { workspaceId: ws.workspaceId, teamId, userId: owner.user.id, role: "owner" });

      const res = await app.inject({
        method: "DELETE",
        url: `/api/v1/workspaces/${ws.workspaceId}/teams/${teamId}`,
        headers: owner.headers,
        payload: { pages: "trash" },
      });
      expect(res.statusCode).toBe(204);
    });

    it("400 VALIDATION_FAILED when the target is the deleted team", async () => {
      const owner = await signedIn("del-bad-target");
      const ws = await seedWorkspace(db, { owner: owner.user });
      const teamId = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Self", visibility: "open" });
      await seedTeamMember(db, { workspaceId: ws.workspaceId, teamId, userId: owner.user.id, role: "owner" });

      const res = await app.inject({
        method: "DELETE",
        url: `/api/v1/workspaces/${ws.workspaceId}/teams/${teamId}`,
        headers: owner.headers,
        payload: { pages: "move", targetTeamId: teamId },
      });
      expect(res.statusCode).toBe(400);
      expect(ApiError.parse(res.json()).error.code).toBe("VALIDATION_FAILED");
    });
  });
});
