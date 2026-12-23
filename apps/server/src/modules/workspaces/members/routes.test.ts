import {
  ApiError,
  ListMembersResponse,
  UpdateMemberRoleResponse,
  type UserId,
} from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp } from "../../../../test/harness/app.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { createFakeAuth } from "../../../../test/harness/fake-auth.ts";
import { ctxPlugin } from "../../../http/ctx.ts";
import { newId } from "../../../ids.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { getUsersByIds } from "../../identity/index.ts";
import { createTestWorkspaces, seedMember, seedWorkspace } from "../test-helpers.ts";
import { createMemberService, membersPlugin } from "./public.ts";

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

const headersFor = (userId: UserId, cookie: string) => ({
  cookie: `tn-fake=${cookie}`,
  "x-tn-account": "0",
  "x-tn-user": userId,
});

describe("members routes", () => {
  let app: FastifyInstance;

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

  describe("listWorkspaceMembers", () => {
    it("lists members for a workspace member", async () => {
      const owner = await signedIn("owner");
      const member = await signedIn("member");
      const ws = await seedWorkspace(db, { owner: owner.user });
      await seedMember(db, { workspaceId: ws.workspaceId, userId: member.user.id, role: "member" });

      const res = await app.inject({
        method: "GET",
        url: `/api/v1/workspaces/${ws.workspaceId}/members`,
        headers: member.headers,
      });
      expect(res.statusCode).toBe(200);
      const body = ListMembersResponse.parse(res.json());
      expect(body.members.map((m) => m.userId).sort()).toEqual([owner.user.id, member.user.id].sort());
    });
  });

  describe("updateWorkspaceMemberRole", () => {
    it("updates a member role and enforces 403 ROLE_NOT_ALLOWED and 409 LAST_OWNER", async () => {
      const owner = await signedIn("owner");
      const admin = await signedIn("admin");
      const member = await signedIn("member");
      const ws = await seedWorkspace(db, { owner: owner.user });
      await seedMember(db, { workspaceId: ws.workspaceId, userId: admin.user.id, role: "admin" });
      await seedMember(db, { workspaceId: ws.workspaceId, userId: member.user.id, role: "member" });

      const okRes = await app.inject({
        method: "PATCH",
        url: `/api/v1/workspaces/${ws.workspaceId}/members/${member.user.id}`,
        headers: owner.headers,
        payload: { role: "admin" },
      });
      expect(okRes.statusCode).toBe(200);
      expect(UpdateMemberRoleResponse.parse(okRes.json()).member.role).toBe("admin");

      const roleNotAllowed = await app.inject({
        method: "PATCH",
        url: `/api/v1/workspaces/${ws.workspaceId}/members/${owner.user.id}`,
        headers: admin.headers,
        payload: { role: "member" },
      });
      expect(roleNotAllowed.statusCode).toBe(403);
      expect(ApiError.parse(roleNotAllowed.json()).error.code).toBe("ROLE_NOT_ALLOWED");

      const lastOwner = await app.inject({
        method: "PATCH",
        url: `/api/v1/workspaces/${ws.workspaceId}/members/${owner.user.id}`,
        headers: owner.headers,
        payload: { role: "admin" },
      });
      expect(lastOwner.statusCode).toBe(409);
      expect(ApiError.parse(lastOwner.json()).error.code).toBe("LAST_OWNER");
    });
  });

  describe("removeWorkspaceMember", () => {
    it("removes another member (204) and enforces 409 LAST_OWNER on self-leave", async () => {
      const owner = await signedIn("owner");
      const member = await signedIn("member");
      const ws = await seedWorkspace(db, { owner: owner.user });
      await seedMember(db, { workspaceId: ws.workspaceId, userId: member.user.id, role: "member" });

      const delRes = await app.inject({
        method: "DELETE",
        url: `/api/v1/workspaces/${ws.workspaceId}/members/${member.user.id}`,
        headers: owner.headers,
      });
      expect(delRes.statusCode).toBe(204);
      expect(delRes.body).toBe("");

      const lastOwner = await app.inject({
        method: "DELETE",
        url: `/api/v1/workspaces/${ws.workspaceId}/members/${owner.user.id}`,
        headers: owner.headers,
      });
      expect(lastOwner.statusCode).toBe(409);
      expect(ApiError.parse(lastOwner.json()).error.code).toBe("LAST_OWNER");
    });
  });

  describe("IDOR", () => {
    it.each([
      { name: "list foreign workspace", method: "GET" as const, target: "foreignWs" as const },
      { name: "patch foreign workspace", method: "PATCH" as const, target: "foreignWs" as const },
      { name: "delete foreign workspace", method: "DELETE" as const, target: "foreignWs" as const },
      { name: "patch user not in workspace A", method: "PATCH" as const, target: "foreignUser" as const },
      { name: "delete user not in workspace A", method: "DELETE" as const, target: "foreignUser" as const },
    ])("$name → 404 NOT_FOUND", async ({ method, target }) => {
      const ownerA = await signedIn("ownerA");
      const ownerB = await signedIn("ownerB");
      const wsA = await seedWorkspace(db, { owner: ownerA.user });
      const wsB = await seedWorkspace(db, { owner: ownerB.user });

      const url =
        target === "foreignWs"
          ? `/api/v1/workspaces/${wsB.workspaceId}/members${method === "GET" ? "" : `/${ownerB.user.id}`}`
          : `/api/v1/workspaces/${wsA.workspaceId}/members/${ownerB.user.id}`;
      const res = await app.inject({
        method,
        url,
        headers: ownerA.headers,
        ...(method === "PATCH" ? { payload: { role: "admin" } } : {}),
      });
      expect(res.statusCode).toBe(404);
      expect(ApiError.parse(res.json()).error.code).toBe("NOT_FOUND");
    });
  });
});
