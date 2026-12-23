import {
  ApiError,
  JoinTeamResponse,
  ListTeamJoinRequestsResponse,
  ListTeamMembersResponse,
  TeamMemberResponse,
  type UserId,
} from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp } from "../../../../../test/harness/app.ts";
import { closeTestDb, getTestDb } from "../../../../../test/harness/db.ts";
import { createFakeAuth } from "../../../../../test/harness/fake-auth.ts";
import { ctxPlugin } from "../../../../http/ctx.ts";
import { newId } from "../../../../ids.ts";
import { seedUser } from "../../../identity/test-helpers.ts";
import { getUsersByIds } from "../../../identity/index.ts";
import { createTeamGate } from "../../team-gate.ts";
import { createTestWorkspaces, seedMember, seedTeam, seedTeamMember, seedWorkspace } from "../../test-helpers.ts";
import { teamMembershipPlugin } from "./public.ts";
import { createTeamMembershipService } from "./service.ts";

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

const headersFor = (userId: UserId, cookie: string) => ({
  cookie: `tn-fake=${cookie}`,
  "x-tn-account": "0",
  "x-tn-user": userId,
});

describe("teamMembership routes", () => {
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

  async function signedIn(tag: string) {
    const user = await seedUser(db, { email: `${tag}-${newId().slice(-12)}@example.test`, name: tag });
    auth.addDevice(`dev-${user.id}`, [user]);
    return { user, headers: headersFor(user.id, `dev-${user.id}`) };
  }

  describe("listTeamMembers", () => {
    it("returns members of a readable team", async () => {
      const owner = await signedIn("owner");
      const ws = await seedWorkspace(db, { owner: owner.user });
      const res = await app.inject({
        method: "GET",
        url: `/api/v1/workspaces/${ws.workspaceId}/teams/${ws.teamId}/members`,
        headers: owner.headers,
      });
      expect(res.statusCode).toBe(200);
      expect(ListTeamMembersResponse.parse(res.json()).members).toHaveLength(1);
    });
  });

  describe("addTeamMember", () => {
    it("adds a workspace member to a team", async () => {
      const owner = await signedIn("owner");
      const ws = await seedWorkspace(db, { owner: owner.user });
      const team = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Eng", visibility: "open" });
      const member = await seedMember(db, { workspaceId: ws.workspaceId });

      const res = await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${ws.workspaceId}/teams/${team}/members`,
        headers: owner.headers,
        payload: { userId: member.userId, role: "member" },
      });
      expect(res.statusCode).toBe(201);
      expect(TeamMemberResponse.parse(res.json()).member.userId).toBe(member.userId);
    });
  });

  describe("updateTeamMemberRole", () => {
    it("updates a team member role and returns ApiError on LAST_OWNER", async () => {
      const owner = await signedIn("owner");
      const ws = await seedWorkspace(db, { owner: owner.user });
      const team = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Eng", visibility: "open" });
      const member = await signedIn("member");
      await seedMember(db, { workspaceId: ws.workspaceId, userId: member.user.id });
      await seedTeamMember(db, { workspaceId: ws.workspaceId, teamId: team, userId: member.user.id, role: "owner" });

      const ok = await app.inject({
        method: "PATCH",
        url: `/api/v1/workspaces/${ws.workspaceId}/teams/${team}/members/${member.user.id}`,
        headers: owner.headers,
        payload: { role: "member" },
      });
      expect(ok.statusCode).toBe(200);
      expect(TeamMemberResponse.parse(ok.json()).member.role).toBe("member");

      await app.inject({
        method: "PATCH",
        url: `/api/v1/workspaces/${ws.workspaceId}/teams/${team}/members/${member.user.id}`,
        headers: owner.headers,
        payload: { role: "owner" },
      });
      const last = await app.inject({
        method: "PATCH",
        url: `/api/v1/workspaces/${ws.workspaceId}/teams/${team}/members/${member.user.id}`,
        headers: member.headers,
        payload: { role: "member" },
      });
      expect(last.statusCode).toBe(409);
      expect(ApiError.parse(last.json()).error.code).toBe("LAST_OWNER");
    });
  });

  describe("removeTeamMember", () => {
    it("removes a member with 204", async () => {
      const owner = await signedIn("owner");
      const ws = await seedWorkspace(db, { owner: owner.user });
      const team = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Eng", visibility: "open" });
      const member = await seedMember(db, { workspaceId: ws.workspaceId });
      await seedTeamMember(db, { workspaceId: ws.workspaceId, teamId: team, userId: member.userId });

      const res = await app.inject({
        method: "DELETE",
        url: `/api/v1/workspaces/${ws.workspaceId}/teams/${team}/members/${member.userId}`,
        headers: owner.headers,
      });
      expect(res.statusCode).toBe(204);
    });
  });

  describe("joinTeam", () => {
    it("joins an open team and requests a closed team", async () => {
      const owner = await signedIn("owner");
      const ws = await seedWorkspace(db, { owner: owner.user });
      const closed = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Closed", visibility: "closed" });
      const member = await signedIn("member");
      await seedMember(db, { workspaceId: ws.workspaceId, userId: member.user.id });

      const res = await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${ws.workspaceId}/teams/${closed}/join`,
        headers: member.headers,
      });
      expect(res.statusCode).toBe(200);
      expect(JoinTeamResponse.parse(res.json()).status).toBe("requested");
    });
  });

  describe("listTeamJoinRequests", () => {
    it("lists pending join requests", async () => {
      const owner = await signedIn("owner");
      const ws = await seedWorkspace(db, { owner: owner.user });
      const closed = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Closed", visibility: "closed" });
      const member = await signedIn("member");
      await seedMember(db, { workspaceId: ws.workspaceId, userId: member.user.id });
      await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${ws.workspaceId}/teams/${closed}/join`,
        headers: member.headers,
      });

      const res = await app.inject({
        method: "GET",
        url: `/api/v1/workspaces/${ws.workspaceId}/teams/${closed}/requests`,
        headers: owner.headers,
      });
      expect(res.statusCode).toBe(200);
      expect(ListTeamJoinRequestsResponse.parse(res.json()).requests.map((r) => r.userId)).toEqual([member.user.id]);
    });
  });

  describe("approveTeamJoinRequest", () => {
    it("approves a join request with 204", async () => {
      const owner = await signedIn("owner");
      const ws = await seedWorkspace(db, { owner: owner.user });
      const closed = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Closed", visibility: "closed" });
      const member = await signedIn("member");
      await seedMember(db, { workspaceId: ws.workspaceId, userId: member.user.id });
      await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${ws.workspaceId}/teams/${closed}/join`,
        headers: member.headers,
      });

      const res = await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${ws.workspaceId}/teams/${closed}/requests/${member.user.id}/approve`,
        headers: owner.headers,
      });
      expect(res.statusCode).toBe(204);
    });
  });

  describe("denyTeamJoinRequest", () => {
    it("denies a join request with 204", async () => {
      const owner = await signedIn("owner");
      const ws = await seedWorkspace(db, { owner: owner.user });
      const closed = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Closed", visibility: "closed" });
      const member = await signedIn("member");
      await seedMember(db, { workspaceId: ws.workspaceId, userId: member.user.id });
      await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${ws.workspaceId}/teams/${closed}/join`,
        headers: member.headers,
      });

      const res = await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${ws.workspaceId}/teams/${closed}/requests/${member.user.id}/deny`,
        headers: owner.headers,
      });
      expect(res.statusCode).toBe(204);
    });
  });

  describe("IDOR isolation", () => {
    it.each([
      { method: "GET" as const, path: (ws: string, team: string) => `/api/v1/workspaces/${ws}/teams/${team}/members` },
      {
        method: "POST" as const,
        path: (ws: string, team: string) => `/api/v1/workspaces/${ws}/teams/${team}/members`,
        payload: { userId: "01950000-0000-7000-8000-000000000002", role: "member" },
      },
      {
        method: "PATCH" as const,
        path: (ws: string, team: string, u: string) => `/api/v1/workspaces/${ws}/teams/${team}/members/${u}`,
        payload: { role: "member" },
      },
      {
        method: "DELETE" as const,
        path: (ws: string, team: string, u: string) => `/api/v1/workspaces/${ws}/teams/${team}/members/${u}`,
      },
      { method: "POST" as const, path: (ws: string, team: string) => `/api/v1/workspaces/${ws}/teams/${team}/join` },
      { method: "GET" as const, path: (ws: string, team: string) => `/api/v1/workspaces/${ws}/teams/${team}/requests` },
      {
        method: "POST" as const,
        path: (ws: string, team: string, u: string) => `/api/v1/workspaces/${ws}/teams/${team}/requests/${u}/approve`,
      },
      {
        method: "POST" as const,
        path: (ws: string, team: string, u: string) => `/api/v1/workspaces/${ws}/teams/${team}/requests/${u}/deny`,
      },
    ])("$method foreign :teamId under workspace A → 404", async ({ method, path, payload }) => {
      const ownerA = await signedIn("ownerA");
      const wsA = await seedWorkspace(db, { owner: ownerA.user });
      const wsB = await seedWorkspace(db);
      const res = await app.inject({
        method,
        url: path(wsA.workspaceId, wsB.teamId, wsB.userId),
        headers: ownerA.headers,
        ...(payload === undefined ? {} : { payload }),
      });
      expect(res.statusCode).toBe(404);
      expect(ApiError.parse(res.json()).error.code).toBe("NOT_FOUND");
    });

    it.each([
      {
        method: "POST" as const,
        path: (ws: string, team: string) => `/api/v1/workspaces/${ws}/teams/${team}/members`,
        body: (u: string) => ({ userId: u, role: "member" }),
      },
      {
        method: "PATCH" as const,
        path: (ws: string, team: string, u: string) => `/api/v1/workspaces/${ws}/teams/${team}/members/${u}`,
        body: () => ({ role: "owner" }),
      },
      {
        method: "DELETE" as const,
        path: (ws: string, team: string, u: string) => `/api/v1/workspaces/${ws}/teams/${team}/members/${u}`,
      },
      {
        method: "POST" as const,
        path: (ws: string, team: string, u: string) => `/api/v1/workspaces/${ws}/teams/${team}/requests/${u}/approve`,
      },
      {
        method: "POST" as const,
        path: (ws: string, team: string, u: string) => `/api/v1/workspaces/${ws}/teams/${team}/requests/${u}/deny`,
      },
    ])("$method :userId not a member of A → 404", async ({ method, path, body }) => {
      const ownerA = await signedIn("ownerA");
      const wsA = await seedWorkspace(db, { owner: ownerA.user });
      const outsider = await signedIn("outsider");
      const res = await app.inject({
        method,
        url: path(wsA.workspaceId, wsA.teamId, outsider.user.id),
        headers: ownerA.headers,
        ...(body === undefined ? {} : { payload: body(outsider.user.id) }),
      });
      expect(res.statusCode).toBe(404);
      expect(ApiError.parse(res.json()).error.code).toBe("NOT_FOUND");
    });

    it("approve/deny a request belonging to another team → 404, no change", async () => {
      const owner = await signedIn("owner");
      const ws = await seedWorkspace(db, { owner: owner.user });
      const team1 = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Closed1", visibility: "closed" });
      const team2 = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Closed2", visibility: "closed" });
      const requester = await signedIn("req");
      await seedMember(db, { workspaceId: ws.workspaceId, userId: requester.user.id });

      await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${ws.workspaceId}/teams/${team1}/join`,
        headers: requester.headers,
      });

      const appRes = await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${ws.workspaceId}/teams/${team2}/requests/${requester.user.id}/approve`,
        headers: owner.headers,
      });
      expect(appRes.statusCode).toBe(404);
      expect(ApiError.parse(appRes.json()).error.code).toBe("NOT_FOUND");

      const denyRes = await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${ws.workspaceId}/teams/${team2}/requests/${requester.user.id}/deny`,
        headers: owner.headers,
      });
      expect(denyRes.statusCode).toBe(404);

      const stillPending = await app.inject({
        method: "GET",
        url: `/api/v1/workspaces/${ws.workspaceId}/teams/${team1}/requests`,
        headers: owner.headers,
      });
      expect(ListTeamJoinRequestsResponse.parse(stillPending.json()).requests.map((r) => r.userId)).toEqual([
        requester.user.id,
      ]);
      const notMember = await app.inject({
        method: "GET",
        url: `/api/v1/workspaces/${ws.workspaceId}/teams/${team2}/members`,
        headers: owner.headers,
      });
      expect(ListTeamMembersResponse.parse(notMember.json()).members).toEqual([]);
    });
  });
});
