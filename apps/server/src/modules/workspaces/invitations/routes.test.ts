import {
  AcceptInvitationResponse,
  ApiError,
  CreateInvitationResponse,
  InvitationLinkResponse,
  ListInvitationsResponse,
  MyInvitationList,
  PreviewInvitationResponse,
  type UserId,
} from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp } from "../../../../test/harness/app.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { createFakeAuth } from "../../../../test/harness/fake-auth.ts";
import { ctxPlugin } from "../../../http/ctx.ts";
import { rateLimitPlugin } from "../../../http/rate-limit.ts";
import { newId } from "../../../ids.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { getUsersByIds } from "../../identity/index.ts";
import { createTestWorkspaces, seedWorkspace } from "../test-helpers.ts";
import { createInvitationInbox } from "./inbox-service.ts";
import { createInvitationService, invitationsPlugin } from "./public.ts";

const db = getTestDb();
const w = createTestWorkspaces(db);
const capturedLogs: string[] = [];
const service = createInvitationService({
  db,
  write: w.write,
  jobs: w.write.jobs,
  env: { inviteSecret: "test-secret-for-routes-tests-0123", appUrl: "http://localhost:4346" },
  identity: { getUsersByIds: (conn, ids) => getUsersByIds(conn, ids) },
  access: w.access,
  now: () => new Date(),
  newId,
  log: {
    info: (o: unknown) => capturedLogs.push(JSON.stringify(o)),
    warn: (o: unknown) => capturedLogs.push(JSON.stringify(o)),
    error: (o: unknown) => capturedLogs.push(JSON.stringify(o)),
  },
});
const auth = createFakeAuth();
const inbox = createInvitationInbox({
  db,
  write: w.write,
  identity: { getUsersByIds: (conn, ids) => getUsersByIds(conn, ids) },
  newId,
  now: () => new Date(),
});

const headersFor = (userId: UserId, cookie: string) => ({
  cookie: `tn-fake=${cookie}`,
  "x-tn-account": "0",
  "x-tn-user": userId,
});

describe("invitations routes", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildTestApp({
      plugins: [
        {
          plugin: async (a) => {
            await a.register(rateLimitPlugin);
            await a.register(ctxPlugin, { auth, newId });
            await a.register(invitationsPlugin({ service, access: w.access, inbox }));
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

  async function verifiedGuest(tag: string) {
    const user = await seedUser(db, {
      email: `${tag}-${newId().slice(-12)}@example.test`,
      name: tag,
      emailVerified: true,
    });
    auth.addDevice(`dev-${user.id}`, [user]);
    return { user, headers: headersFor(user.id, `dev-${user.id}`) };
  }

  async function inviteByEmail(ownerHeaders: Record<string, string>, workspaceId: string, email: string) {
    const res = await app.inject({
      method: "POST",
      url: `/api/v1/workspaces/${workspaceId}/invitations`,
      headers: ownerHeaders,
      payload: { email, role: "member", mode: "strict" },
    });
    return CreateInvitationResponse.parse(res.json());
  }

  describe("createInvitation", () => {
    it("creates an invitation (201) and rejects oversized body (413)", async () => {
      const owner = await signedIn("owner");
      const ws = await seedWorkspace(db, { owner: owner.user });
      const res = await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${ws.workspaceId}/invitations`,
        headers: owner.headers,
        payload: { role: "member", mode: "any" },
      });
      expect(res.statusCode).toBe(201);
      const body = CreateInvitationResponse.parse(res.json());
      const token = body.link.split("/invite/")[1] ?? "";
      expect(capturedLogs.join("")).not.toContain(token);

      const big = await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${ws.workspaceId}/invitations`,
        headers: owner.headers,
        payload: { role: "member", mode: "any", pad: "x".repeat(20_000) },
      });
      expect(big.statusCode).toBe(413);
      expect(ApiError.parse(big.json()).error.code).toBe("PAYLOAD_TOO_LARGE");
    });
  });

  describe("listInvitations", () => {
    it("lists pending invitations (200)", async () => {
      const owner = await signedIn("list-owner");
      const ws = await seedWorkspace(db, { owner: owner.user });
      await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${ws.workspaceId}/invitations`,
        headers: owner.headers,
        payload: { role: "member", mode: "any" },
      });
      const res = await app.inject({
        method: "GET",
        url: `/api/v1/workspaces/${ws.workspaceId}/invitations`,
        headers: owner.headers,
      });
      expect(res.statusCode).toBe(200);
      expect(ListInvitationsResponse.parse(res.json()).invitations.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe("getInvitationLink", () => {
    it("returns the invite link (200)", async () => {
      const owner = await signedIn("link-owner");
      const ws = await seedWorkspace(db, { owner: owner.user });
      const created = CreateInvitationResponse.parse(
        (
          await app.inject({
            method: "POST",
            url: `/api/v1/workspaces/${ws.workspaceId}/invitations`,
            headers: owner.headers,
            payload: { role: "member", mode: "any" },
          })
        ).json(),
      );
      const res = await app.inject({
        method: "GET",
        url: `/api/v1/workspaces/${ws.workspaceId}/invitations/${created.invitation.id}/link`,
        headers: owner.headers,
      });
      expect(res.statusCode).toBe(200);
      expect(InvitationLinkResponse.parse(res.json()).link).toBe(created.link);
    });
  });

  describe("revokeInvitation", () => {
    it("revokes a pending invitation (204)", async () => {
      const owner = await signedIn("rev-owner");
      const ws = await seedWorkspace(db, { owner: owner.user });
      const created = CreateInvitationResponse.parse(
        (
          await app.inject({
            method: "POST",
            url: `/api/v1/workspaces/${ws.workspaceId}/invitations`,
            headers: owner.headers,
            payload: { role: "member", mode: "any" },
          })
        ).json(),
      );
      const res = await app.inject({
        method: "DELETE",
        url: `/api/v1/workspaces/${ws.workspaceId}/invitations/${created.invitation.id}`,
        headers: owner.headers,
        payload: {},
      });
      expect(res.statusCode).toBe(204);
    });
  });

  describe("previewInvitation", () => {
    it("previews an invitation (200) and returns INVITE_INVALID (404) for unknown token", async () => {
      const owner = await signedIn("prev-owner");
      const guest = await signedIn("prev-guest");
      const ws = await seedWorkspace(db, { owner: owner.user });
      const created = CreateInvitationResponse.parse(
        (
          await app.inject({
            method: "POST",
            url: `/api/v1/workspaces/${ws.workspaceId}/invitations`,
            headers: owner.headers,
            payload: { role: "member", mode: "any" },
          })
        ).json(),
      );
      const token = created.link.split("/invite/")[1] ?? "";
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/invitations/preview",
        headers: guest.headers,
        payload: { token },
      });
      expect(res.statusCode).toBe(200);
      expect(PreviewInvitationResponse.parse(res.json()).status).toBe("pending");

      const bad = await app.inject({
        method: "POST",
        url: "/api/v1/invitations/preview",
        headers: guest.headers,
        payload: { token: "z".repeat(43) },
      });
      expect(bad.statusCode).toBe(404);
      expect(ApiError.parse(bad.json()).error.code).toBe("INVITE_INVALID");
    });
  });

  describe("acceptInvitation", () => {
    it("accepts an invitation (200) and rate-limits the 31st redeem/hour (429)", async () => {
      const owner = await signedIn("acc-owner");
      const guest = await signedIn("acc-guest");
      const ws = await seedWorkspace(db, { owner: owner.user });
      const created = CreateInvitationResponse.parse(
        (
          await app.inject({
            method: "POST",
            url: `/api/v1/workspaces/${ws.workspaceId}/invitations`,
            headers: owner.headers,
            payload: { role: "member", mode: "any" },
          })
        ).json(),
      );
      const token = created.link.split("/invite/")[1] ?? "";
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/invitations/accept",
        headers: guest.headers,
        payload: { token },
      });
      expect(res.statusCode).toBe(200);
      expect(AcceptInvitationResponse.parse(res.json()).workspaceId).toBe(ws.workspaceId);

      // Exhaust the remaining 29 redeem calls for guest, then assert 31st is 429
      for (let i = 0; i < 29; i += 1) {
        await app.inject({
          method: "POST",
          url: "/api/v1/invitations/preview",
          headers: guest.headers,
          payload: { token },
        });
      }
      const limited = await app.inject({
        method: "POST",
        url: "/api/v1/invitations/preview",
        headers: guest.headers,
        payload: { token },
      });
      expect(limited.statusCode).toBe(429);
      expect(ApiError.parse(limited.json()).error.code).toBe("RATE_LIMITED");
    });
  });

  describe("listMyInvitations", () => {
    it("200 lists only invitations addressed to the caller's verified email", async () => {
      const owner = await signedIn("mine-owner");
      const guest = await verifiedGuest("mine-guest");
      const ws = await seedWorkspace(db, { owner: owner.user, name: "Mine WS" });
      await inviteByEmail(owner.headers, ws.workspaceId, guest.user.email);

      const res = await app.inject({ method: "GET", url: "/api/v1/me/invitations", headers: guest.headers });
      expect(res.statusCode).toBe(200);
      const body = MyInvitationList.parse(res.json());
      expect(body.items).toHaveLength(1);
      expect(body.items[0]?.workspaceName).toBe("Mine WS");
    });
  });

  describe("acceptMyInvitation", () => {
    it("200 accepts an invitation addressed to the caller", async () => {
      const owner = await signedIn("accept-mine-owner");
      const guest = await verifiedGuest("accept-mine-guest");
      const ws = await seedWorkspace(db, { owner: owner.user });
      const created = await inviteByEmail(owner.headers, ws.workspaceId, guest.user.email);

      const res = await app.inject({
        method: "POST",
        url: `/api/v1/me/invitations/${created.invitation.id}/accept`,
        headers: guest.headers,
      });
      expect(res.statusCode).toBe(200);
      expect(AcceptInvitationResponse.parse(res.json()).workspaceId).toBe(ws.workspaceId);
    });
  });

  describe("declineMyInvitation", () => {
    it("204 declines an invitation addressed to the caller", async () => {
      const owner = await signedIn("decline-mine-owner");
      const guest = await verifiedGuest("decline-mine-guest");
      const ws = await seedWorkspace(db, { owner: owner.user });
      const created = await inviteByEmail(owner.headers, ws.workspaceId, guest.user.email);

      const res = await app.inject({
        method: "POST",
        url: `/api/v1/me/invitations/${created.invitation.id}/decline`,
        headers: guest.headers,
      });
      expect(res.statusCode).toBe(204);
    });
  });

  describe("declineInvitationByToken", () => {
    it("204 declines an email invitation from its link", async () => {
      const owner = await signedIn("decline-token-owner");
      const guest = await verifiedGuest("decline-token-guest");
      const ws = await seedWorkspace(db, { owner: owner.user });
      const created = await inviteByEmail(owner.headers, ws.workspaceId, guest.user.email);
      const token = created.link.split("/invite/")[1] ?? "";

      const res = await app.inject({
        method: "POST",
        url: "/api/v1/invitations/decline",
        headers: guest.headers,
        payload: { token },
      });
      expect(res.statusCode).toBe(204);
    });
  });

  describe("IDOR", () => {
    it.each([
      { method: "GET" as const, suffix: "/link" },
      { method: "DELETE" as const, suffix: "" },
    ])("$method foreign workspace invitationId returns 404 without mutating", async ({ method, suffix }) => {
      const ownerA = await signedIn("idor-a");
      const ownerB = await signedIn("idor-b");
      const wsA = await seedWorkspace(db, { owner: ownerA.user });
      const wsB = await seedWorkspace(db, { owner: ownerB.user });
      const invB = CreateInvitationResponse.parse(
        (
          await app.inject({
            method: "POST",
            url: `/api/v1/workspaces/${wsB.workspaceId}/invitations`,
            headers: ownerB.headers,
            payload: { role: "member", mode: "any" },
          })
        ).json(),
      );

      const res = await app.inject({
        method,
        url: `/api/v1/workspaces/${wsA.workspaceId}/invitations/${invB.invitation.id}${suffix}`,
        headers: ownerA.headers,
        ...(method === "DELETE" ? { payload: {} } : {}),
      });
      expect(res.statusCode).toBe(404);
      expect(ApiError.parse(res.json()).error.code).toBe("NOT_FOUND");

      // Confirm B's invite is still intact
      const linkB = await app.inject({
        method: "GET",
        url: `/api/v1/workspaces/${wsB.workspaceId}/invitations/${invB.invitation.id}/link`,
        headers: ownerB.headers,
      });
      expect(linkB.statusCode).toBe(200);
    });
  });
});
