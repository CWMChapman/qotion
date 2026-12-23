import {
  ACCOUNT_HEADER,
  ApiError,
  PushConfig,
  PushStatusResponse,
  PushSubscribeResponse,
  PushSubscriptionId,
  PushUnsubscribeResponse,
  USER_HEADER,
  type UserId,
} from "@tn/core/contracts";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp } from "../../../../test/harness/app.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { createFakeAuth } from "../../../../test/harness/fake-auth.ts";
import { expectRoutesDocumented } from "../../../../test/harness/openapi.ts";
import { ctxPlugin } from "../../../http/ctx.ts";
import { securityPlugin } from "../../../http/security.ts";
import { newId } from "../../../ids.ts";
import { createNonePush } from "../../../infra/push/none.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { assertEveryMethodIsOp } from "../../workspaces/index.ts";
import { pushSubscriptions } from "../tables.ts";
import {
  bumpFailure,
  deleteById,
  listSubscriptionsForUser,
  markSuccess,
  upsertSubscription,
} from "./repo.ts";
import { pushSubscriptionsPlugin } from "./routes.ts";
import { createPushSubscriptionsService, createSessionRevokedHandler } from "./service.ts";

const APP_ORIGIN = "http://localhost:3000";
const VALID_P256DH = "B".repeat(87);
const VALID_P256DH_ALT = "C".repeat(87);
const VALID_AUTH = "a".repeat(22);
const VALID_AUTH_ALT = "b".repeat(22);
const TEST_VAPID_PUBLIC = "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U";

const db = getTestDb();
const auth = createFakeAuth();
auth.onSessionRevoked(createSessionRevokedHandler({ orm: db.orm }));

const service = createPushSubscriptionsService({
  pool: db.pool,
  orm: db.orm,
  push: { enabled: true, vapidPublicKey: TEST_VAPID_PUBLIC },
  newId,
});

let app: FastifyInstance;
let userA: UserId;
let userB: UserId;
let seededUserA: Awaited<ReturnType<typeof seedUser>>;
let seededUserB: Awaited<ReturnType<typeof seedUser>>;

function authHeaders(uid: UserId, cookie: string, extra: Record<string, string> = {}) {
  return {
    cookie: `tn-fake=${cookie}`,
    [ACCOUNT_HEADER]: "0",
    [USER_HEADER]: uid,
    origin: APP_ORIGIN,
    ...extra,
  };
}

describe("notifications push-subscriptions", () => {
  beforeAll(async () => {
    const seededA = await seedUser(db, {
      email: `push-a-${newId().slice(-8)}@example.test`,
      name: "Push User A",
    });
    const seededB = await seedUser(db, {
      email: `push-b-${newId().slice(-8)}@example.test`,
      name: "Push User B",
    });
    seededUserA = seededA;
    seededUserB = seededB;
    userA = seededA.id;
    userB = seededB.id;
    auth.addDevice("push-dev-a1", [seededA]);
    auth.addDevice("push-dev-a2", [seededA]);
    auth.addDevice("push-dev-b1", [seededB]);

    app = await buildTestApp({
      plugins: [
        {
          plugin: async (a) => {
            await a.register(securityPlugin, {
              appOrigin: APP_ORIGIN,
              webMode: "off",
              nodeEnv: "test",
              scriptHashes: [],
              hmr: null,
            });
            await a.register(ctxPlugin, { auth, newId });
            await a.register(pushSubscriptionsPlugin, { service });
          },
        },
      ],
    });
  });

  afterAll(async () => {
    await app.close();
    await closeTestDb();
  });

  it("guards every service method with selfOp", () => {
    assertEveryMethodIsOp({ ...service });
  });

  it("validates endpoint allowlist and handles shared-browser subscribe/unsubscribe", async () => {
    // Non-allowlisted endpoint -> 400 PUSH_ENDPOINT_NOT_ALLOWED
    const badRes = await app.inject({
      method: "POST",
      url: "/api/v1/notifications/push/subscriptions",
      headers: authHeaders(userA, "push-dev-a1", { "content-type": "application/json" }),
      payload: {
        endpoint: "https://evil.example/push/123",
        keys: { p256dh: VALID_P256DH, auth: VALID_AUTH },
      },
    });
    expect(badRes.statusCode).toBe(400);
    expect(ApiError.parse(badRes.json()).error.code).toBe("PUSH_ENDPOINT_NOT_ALLOWED");

    const sharedEndpoint = `https://fcm.googleapis.com/fcm/send/shared-${newId()}`;

    // Allowlisted endpoint for user A -> 201
    const resA = await app.inject({
      method: "POST",
      url: "/api/v1/notifications/push/subscriptions",
      headers: authHeaders(userA, "push-dev-a1", { "content-type": "application/json" }),
      payload: {
        endpoint: sharedEndpoint,
        keys: { p256dh: VALID_P256DH, auth: VALID_AUTH },
        label: "Laptop A",
      },
    });
    expect(resA.statusCode).toBe(201);
    const parsedA = PushSubscribeResponse.parse(resA.json());

    // Same endpoint for user B -> 201, separate row
    const resB = await app.inject({
      method: "POST",
      url: "/api/v1/notifications/push/subscriptions",
      headers: authHeaders(userB, "push-dev-b1", { "content-type": "application/json" }),
      payload: {
        endpoint: sharedEndpoint,
        keys: { p256dh: VALID_P256DH_ALT, auth: VALID_AUTH_ALT },
      },
    });
    expect(resB.statusCode).toBe(201);
    const parsedB = PushSubscribeResponse.parse(resB.json());
    expect(parsedB.id).not.toBe(parsedA.id);

    const rows = await db.orm
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.endpoint, sharedEndpoint));
    expect(rows).toHaveLength(2);

    // User A deletes -> remaining: 1, User B's row kept
    const delA = await app.inject({
      method: "DELETE",
      url: "/api/v1/notifications/push/subscriptions",
      headers: authHeaders(userA, "push-dev-a1", { "content-type": "application/json" }),
      payload: { endpoint: sharedEndpoint },
    });
    expect(delA.statusCode).toBe(200);
    expect(PushUnsubscribeResponse.parse(delA.json())).toEqual({ remaining: 1 });
    expect((await listSubscriptionsForUser(db.orm, userB)).some((r) => r.endpoint === sharedEndpoint)).toBe(true);

    // User B deletes -> remaining: 0
    const delB = await app.inject({
      method: "DELETE",
      url: "/api/v1/notifications/push/subscriptions",
      headers: authHeaders(userB, "push-dev-b1", { "content-type": "application/json" }),
      payload: { endpoint: sharedEndpoint },
    });
    expect(delB.statusCode).toBe(200);
    expect(PushUnsubscribeResponse.parse(delB.json())).toEqual({ remaining: 0 });
  });

  it("deletes only revoked session rows and rebinds session+keys on re-subscribe", async () => {
    const sharedEndpoint = `https://push.services.mozilla.com/wpush/v2/${newId()}`;
    const otherEndpoint = `https://push.services.mozilla.com/wpush/v2/${newId()}`;

    await app.inject({
      method: "POST",
      url: "/api/v1/notifications/push/subscriptions",
      headers: authHeaders(userA, "push-dev-a1", { "content-type": "application/json" }),
      payload: { endpoint: sharedEndpoint, keys: { p256dh: VALID_P256DH, auth: VALID_AUTH } },
    });
    await app.inject({
      method: "POST",
      url: "/api/v1/notifications/push/subscriptions",
      headers: authHeaders(userB, "push-dev-b1", { "content-type": "application/json" }),
      payload: { endpoint: sharedEndpoint, keys: { p256dh: VALID_P256DH, auth: VALID_AUTH } },
    });
    await app.inject({
      method: "POST",
      url: "/api/v1/notifications/push/subscriptions",
      headers: authHeaders(userA, "push-dev-a2", { "content-type": "application/json" }),
      payload: { endpoint: otherEndpoint, keys: { p256dh: VALID_P256DH, auth: VALID_AUTH } },
    });

    // Re-subscribe userA's sharedEndpoint on session a2 with new keys -> rebinds sessionId + keys together
    const resubRes = await app.inject({
      method: "POST",
      url: "/api/v1/notifications/push/subscriptions",
      headers: authHeaders(userA, "push-dev-a2", { "content-type": "application/json" }),
      payload: {
        endpoint: sharedEndpoint,
        keys: { p256dh: VALID_P256DH_ALT, auth: VALID_AUTH_ALT },
        label: "Rebound",
      },
    });
    expect(resubRes.statusCode).toBe(201);

    const a2Session = (await auth.listAccounts(new Headers({ cookie: "tn-fake=push-dev-a2" })))[0]?.sessionId;
    const b1Session = (await auth.listAccounts(new Headers({ cookie: "tn-fake=push-dev-b1" })))[0]?.sessionId;
    expect(a2Session).toBeDefined();
    expect(b1Session).toBeDefined();

    const userARows = await listSubscriptionsForUser(db.orm, userA);
    const rebound = userARows.find((r) => r.endpoint === sharedEndpoint);
    expect(rebound).toMatchObject({
      sessionId: a2Session,
      p256dh: VALID_P256DH_ALT,
      auth: VALID_AUTH_ALT,
      label: "Rebound",
    });

    // Revoke userB's session -> userB's row deleted, userA's row on sharedEndpoint survives
    if (b1Session !== undefined) await auth.revoke(b1Session);
    expect((await listSubscriptionsForUser(db.orm, userB)).some((r) => r.endpoint === sharedEndpoint)).toBe(false);
    expect((await listSubscriptionsForUser(db.orm, userA)).some((r) => r.endpoint === sharedEndpoint)).toBe(true);

    // Revoke userA's a2 session -> both userA rows on a2 deleted
    if (a2Session !== undefined) await auth.revoke(a2Session);
    expect(await listSubscriptionsForUser(db.orm, userA)).toEqual([]);
  });

  it("enforces caps of 2 per session and 20 per user by evicting the oldest", async () => {
    const capUser = await seedUser(db, {
      email: `push-cap-${newId().slice(-8)}@example.test`,
      name: "Cap User",
    });
    const baseTime = new Date("2026-12-09T10:00:00.000Z");

    // 3rd subscription in one session evicts the 1st (oldest)
    const s1Endpoints = ["s1-1", "s1-2", "s1-3"].map(
      (suffix) => `https://notify.windows.com/${suffix}-${newId()}`,
    );
    for (let i = 0; i < s1Endpoints.length; i += 1) {
      const endpoint = s1Endpoints[i];
      if (endpoint === undefined) continue;
      await upsertSubscription(db.orm, {
        id: PushSubscriptionId.parse(newId()),
        userId: capUser.id,
        sessionId: "cap-sess-1",
        endpoint,
        p256dh: VALID_P256DH,
        auth: VALID_AUTH,
        label: null,
        now: new Date(baseTime.getTime() + i * 1_000),
      });
    }
    const afterSessionCap = await listSubscriptionsForUser(db.orm, capUser.id);
    expect(afterSessionCap.map((r) => r.endpoint)).toEqual([s1Endpoints[2], s1Endpoints[1]]);

    // Add 19 more across distinct sessions so user reaches 21 total -> oldest (s1-2) is evicted, 20 remain
    const extraEndpoints: string[] = [];
    for (let i = 0; i < 19; i += 1) {
      const endpoint = `https://web.push.apple.com/${i}-${newId()}`;
      extraEndpoints.push(endpoint);
      await upsertSubscription(db.orm, {
        id: PushSubscriptionId.parse(newId()),
        userId: capUser.id,
        sessionId: `cap-sess-extra-${i}`,
        endpoint,
        p256dh: VALID_P256DH,
        auth: VALID_AUTH,
        label: null,
        now: new Date(baseTime.getTime() + (i + 10) * 1_000),
      });
    }
    const afterUserCap = await listSubscriptionsForUser(db.orm, capUser.id);
    expect(afterUserCap).toHaveLength(20);
    expect(afterUserCap.some((r) => r.endpoint === s1Endpoints[1])).toBe(false);
    expect(afterUserCap.some((r) => r.endpoint === s1Endpoints[2])).toBe(true);

    // Verify failure/success/deleteById helpers
    const target = afterUserCap[0];
    expect(target).toBeDefined();
    if (target !== undefined) {
      expect(await bumpFailure(db.orm, target.id)).toBe(1);
      await markSuccess(db.orm, target.id, new Date("2026-12-09T12:00:00.000Z"));
      const refreshed = (await listSubscriptionsForUser(db.orm, capUser.id)).find((r) => r.id === target.id);
      expect(refreshed?.failureCount).toBe(0);
      expect(refreshed?.lastSuccessAt).toEqual(new Date("2026-12-09T12:00:00.000Z"));
      await deleteById(db.orm, target.id);
      expect(await listSubscriptionsForUser(db.orm, capUser.id)).toHaveLength(19);
    }
  });

  it("returns push/config, rejects agent actors, validates error shapes, and documents routes", async () => {
    expectRoutesDocumented(app, "/api/v1/notifications", { strict: true });

    // Enabled config
    const cfgRes = await app.inject({
      method: "GET",
      url: "/api/v1/notifications/push/config",
      headers: authHeaders(userA, "push-dev-a1"),
    });
    expect(cfgRes.statusCode).toBe(200);
    expect(PushConfig.parse(cfgRes.json())).toEqual({
      enabled: true,
      vapidPublicKey: TEST_VAPID_PUBLIC,
    });

    // PUSH=none config
    const noneService = createPushSubscriptionsService({
      pool: db.pool,
      orm: db.orm,
      push: createNonePush(),
      newId,
    });
    const noneApp = await buildTestApp({
      plugins: [
        {
          plugin: async (a) => {
            await a.register(securityPlugin, {
              appOrigin: APP_ORIGIN,
              webMode: "off",
              nodeEnv: "test",
              scriptHashes: [],
              hmr: null,
            });
            await a.register(ctxPlugin, { auth, newId });
            await a.register(pushSubscriptionsPlugin, { service: noneService });
          },
        },
      ],
    });
    try {
      const noneRes = await noneApp.inject({
        method: "GET",
        url: "/api/v1/notifications/push/config",
        headers: authHeaders(userA, "push-dev-a1"),
      });
      expect(noneRes.statusCode).toBe(200);
      expect(PushConfig.parse(noneRes.json())).toEqual({
        enabled: false,
        vapidPublicKey: null,
      });
    } finally {
      await noneApp.close();
    }

    // Invalid key length -> 400 VALIDATION_FAILED
    const badKeysRes = await app.inject({
      method: "POST",
      url: "/api/v1/notifications/push/subscriptions",
      headers: authHeaders(userA, "push-dev-a1", { "content-type": "application/json" }),
      payload: {
        endpoint: "https://fcm.googleapis.com/fcm/send/bad-keys",
        keys: { p256dh: "short", auth: "short" },
      },
    });
    expect(badKeysRes.statusCode).toBe(400);
    expect(ApiError.parse(badKeysRes.json()).error.code).toBe("VALIDATION_FAILED");

    // Agent actor -> FORBIDDEN on all 3 selfOps
    const agentCtx = {
      actor: { kind: "agent" as const, userId: userA, clientId: "cli-1", scope: "read_write" as const },
      accountIndex: null,
      sessionId: null,
      clientMutationId: newId(),
      requestId: newId(),
      now: new Date(),
    };
    await expect(service.getConfig(agentCtx, undefined)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      service.subscribe(agentCtx, {
        endpoint: "https://fcm.googleapis.com/fcm/send/agent",
        keys: { p256dh: VALID_P256DH, auth: VALID_AUTH },
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      service.unsubscribe(agentCtx, { endpoint: "https://fcm.googleapis.com/fcm/send/agent" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  describe("getPushSubscriptionStatus", () => {
    it("reports per-account subscription status for a shared endpoint and clears on session revoke (MED-1)", async () => {
      auth.addDevice("push-med1-a1", [seededUserA]);
      auth.addDevice("push-med1-a2", [seededUserA]);
      auth.addDevice("push-med1-b1", [seededUserB]);

      const endpoint = "https://fcm.googleapis.com/fcm/send/med1-shared";
      await app.inject({
        method: "POST",
        url: "/api/v1/notifications/push/subscriptions",
        headers: authHeaders(userA, "push-med1-a1", { "content-type": "application/json" }),
        payload: { endpoint, keys: { p256dh: VALID_P256DH, auth: VALID_AUTH } },
      });

      const aStatus = await app.inject({
        method: "GET",
        url: `/api/v1/notifications/push/subscriptions/status?endpoint=${encodeURIComponent(endpoint)}`,
        headers: authHeaders(userA, "push-med1-a1"),
      });
      expect(aStatus.statusCode).toBe(200);
      expect(PushStatusResponse.parse(aStatus.json())).toEqual({ subscribed: true });

      const bStatus = await app.inject({
        method: "GET",
        url: `/api/v1/notifications/push/subscriptions/status?endpoint=${encodeURIComponent(endpoint)}`,
        headers: authHeaders(userB, "push-med1-b1"),
      });
      expect(bStatus.statusCode).toBe(200);
      expect(PushStatusResponse.parse(bStatus.json())).toEqual({ subscribed: false });

      const a1Session = (await auth.listAccounts(new Headers({ cookie: "tn-fake=push-med1-a1" })))[0]?.sessionId;
      expect(a1Session).toBeDefined();
      if (a1Session !== undefined) await auth.revoke(a1Session);

      const aAfterRevoke = await app.inject({
        method: "GET",
        url: `/api/v1/notifications/push/subscriptions/status?endpoint=${encodeURIComponent(endpoint)}`,
        headers: authHeaders(userA, "push-med1-a2"),
      });
      expect(aAfterRevoke.statusCode).toBe(200);
      expect(PushStatusResponse.parse(aAfterRevoke.json())).toEqual({ subscribed: false });
    });
  });
});
