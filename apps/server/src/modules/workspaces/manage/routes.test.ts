import { ApiError, CreateWorkspaceResponse, UpdateWorkspaceResponse, type UserId } from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp } from "../../../../test/harness/app.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { createFakeAuth } from "../../../../test/harness/fake-auth.ts";
import { ctxPlugin } from "../../../http/ctx.ts";
import { newId } from "../../../ids.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { createTestWorkspaces, seedMember, seedWorkspace } from "../test-helpers.ts";
import { manageWorkspacesPlugin } from "./routes.ts";
import { createManageService } from "./service.ts";

const db = getTestDb();
const w = createTestWorkspaces(db);
const service = createManageService({ orm: db.orm, write: w.write, newId, access: w.access, hooks: w.hooks });
const auth = createFakeAuth();

const headersFor = (userId: UserId, cookie: string) => ({
  cookie: `tn-fake=${cookie}`,
  "x-tn-account": "0",
  "x-tn-user": userId,
});

describe("manage workspaces routes", () => {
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

  async function signedIn(tag: string) {
    const user = await seedUser(db, { email: `${tag}-${newId().slice(-12)}@example.test`, name: tag });
    auth.addDevice(`dev-${user.id}`, [user]);
    return { user, headers: headersFor(user.id, `dev-${user.id}`) };
  }

  describe("createWorkspace", () => {
    it("201 creates a shared workspace with the caller as owner", async () => {
      const { headers } = await signedIn("create-ws");
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/workspaces",
        headers,
        payload: { name: "Design Team", icon: "🎨" },
      });
      expect(res.statusCode).toBe(201);
      const body = CreateWorkspaceResponse.parse(res.json());
      expect(body.workspace).toMatchObject({ name: "Design Team", icon: "🎨", kind: "shared", role: "owner" });
    });

    it("400 VALIDATION_FAILED on empty name", async () => {
      const { headers } = await signedIn("bad-create");
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/workspaces",
        headers,
        payload: { name: "" },
      });
      expect(res.statusCode).toBe(400);
      expect(ApiError.parse(res.json()).error.code).toBe("VALIDATION_FAILED");
    });
  });

  describe("updateWorkspace", () => {
    it("200 renames and updates icon for owner", async () => {
      const owner = await signedIn("patch-owner");
      const seeded = await seedWorkspace(db, { owner: owner.user, name: "Before" });

      const res = await app.inject({
        method: "PATCH",
        url: `/api/v1/workspaces/${seeded.workspaceId}`,
        headers: owner.headers,
        payload: { name: "After", icon: "✨" },
      });
      expect(res.statusCode).toBe(200);
      const body = UpdateWorkspaceResponse.parse(res.json());
      expect(body.workspace).toMatchObject({ id: seeded.workspaceId, name: "After", icon: "✨", role: "owner" });
    });

    it("403 FORBIDDEN for member", async () => {
      const seeded = await seedWorkspace(db, { name: "Team" });
      const member = await signedIn("patch-member");
      await seedMember(db, { workspaceId: seeded.workspaceId, userId: member.user.id, role: "member" });

      const res = await app.inject({
        method: "PATCH",
        url: `/api/v1/workspaces/${seeded.workspaceId}`,
        headers: member.headers,
        payload: { name: "Hijack" },
      });
      expect(res.statusCode).toBe(403);
      expect(ApiError.parse(res.json()).error.code).toBe("FORBIDDEN");
    });

    it("IDOR: foreign workspaceId PATCH -> 404 NOT_FOUND", async () => {
      const seeded = await seedWorkspace(db, { name: "Foreign" });
      const outsider = await signedIn("outsider");

      const res = await app.inject({
        method: "PATCH",
        url: `/api/v1/workspaces/${seeded.workspaceId}`,
        headers: outsider.headers,
        payload: { name: "Hijack" },
      });
      expect(res.statusCode).toBe(404);
      expect(ApiError.parse(res.json()).error.code).toBe("NOT_FOUND");
    });
  });

  describe("deleteWorkspace", () => {
    it("204 soft-deletes a shared workspace for its owner", async () => {
      const owner = await signedIn("delete-owner");
      const seeded = await seedWorkspace(db, { owner: owner.user, name: "Delete me" });

      const res = await app.inject({
        method: "DELETE",
        url: `/api/v1/workspaces/${seeded.workspaceId}`,
        headers: owner.headers,
        payload: { confirmName: "Delete me" },
      });
      expect(res.statusCode).toBe(204);
    });

    it("400 VALIDATION_FAILED when the typed name does not match", async () => {
      const owner = await signedIn("delete-wrong-name");
      const seeded = await seedWorkspace(db, { owner: owner.user, name: "Keep me" });

      const res = await app.inject({
        method: "DELETE",
        url: `/api/v1/workspaces/${seeded.workspaceId}`,
        headers: owner.headers,
        payload: { confirmName: "Something else" },
      });
      expect(res.statusCode).toBe(400);
      expect(ApiError.parse(res.json()).error.code).toBe("VALIDATION_FAILED");
    });

    it("403 FORBIDDEN for a workspace admin", async () => {
      const seeded = await seedWorkspace(db, { name: "Owned by someone else" });
      const admin = await signedIn("delete-admin");
      await seedMember(db, { workspaceId: seeded.workspaceId, userId: admin.user.id, role: "admin" });

      const res = await app.inject({
        method: "DELETE",
        url: `/api/v1/workspaces/${seeded.workspaceId}`,
        headers: admin.headers,
        payload: { confirmName: "Owned by someone else" },
      });
      expect(res.statusCode).toBe(403);
      expect(ApiError.parse(res.json()).error.code).toBe("FORBIDDEN");
    });
  });
});
