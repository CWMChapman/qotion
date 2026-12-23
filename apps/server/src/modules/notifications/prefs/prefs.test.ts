import {
  ACCOUNT_HEADER,
  ApiError,
  DEFAULT_NOTIFICATION_PREFS,
  IF_MATCH_HEADER,
  NotificationPrefsResponse,
  USER_HEADER,
  type UserId,
  type WorkspaceId,
} from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp } from "../../../../test/harness/app.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { createFakeAuth } from "../../../../test/harness/fake-auth.ts";
import { ctxPlugin } from "../../../http/ctx.ts";
import { securityPlugin } from "../../../http/security.ts";
import { newId } from "../../../ids.ts";
import { getUsersByIds } from "../../identity/index.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { createWorkspaceAccess } from "../../workspaces/index.ts";
import { seedWorkspace } from "../../workspaces/test-helpers.ts";
import { notificationPrefs } from "../tables.ts";
import { prefsPlugin } from "./routes.ts";
import { createNotificationPrefsService, getEffectivePrefs } from "./service.ts";

const APP_ORIGIN = "http://localhost:3000";
const db = getTestDb();
const auth = createFakeAuth();
const access = createWorkspaceAccess({ orm: db.orm });
const service = createNotificationPrefsService({ pool: db.pool, orm: db.orm });

let app: FastifyInstance;
let workspaceId: WorkspaceId;
let userId: UserId;
let outsiderId: UserId;

function authHeaders(uid: UserId, cookie: string, extra: Record<string, string> = {}) {
  return {
    cookie: `tn-fake=${cookie}`,
    [ACCOUNT_HEADER]: "0",
    [USER_HEADER]: uid,
    origin: APP_ORIGIN,
    ...extra,
  };
}

describe("notifications prefs", () => {
  beforeAll(async () => {
    const ws = await seedWorkspace(db);
    workspaceId = ws.workspaceId;
    userId = ws.userId;
    const outsider = await seedUser(db, {
      email: `prefs-out-${newId().slice(-8)}@example.test`,
      name: "Outsider",
    });
    outsiderId = outsider.id;
    const [owner] = await getUsersByIds(db, [userId]);
    if (owner === undefined) throw new Error("seeded owner missing");
    auth.addDevice("prefs-owner", [owner]);
    auth.addDevice("prefs-outsider", [outsider]);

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
            await a.register(prefsPlugin, { service, access });
          },
        },
      ],
    });
  });

  afterAll(async () => {
    await app.close();
    await closeTestDb();
  });

  it("returns defaults when absent, updates with If-Match, and rejects stale If-Match (409) and invalid zone (400)", async () => {
    // 1. Defaults when absent (both HTTP and getEffectivePrefs)
    expect(await getEffectivePrefs(db, { userId, workspaceId })).toEqual(DEFAULT_NOTIFICATION_PREFS);
    const getRes = await app.inject({
      method: "GET",
      url: `/api/v1/notifications/prefs?workspaceId=${workspaceId}`,
      headers: authHeaders(userId, "prefs-owner"),
    });
    expect(getRes.statusCode).toBe(200);
    expect(NotificationPrefsResponse.parse(getRes.json())).toEqual({
      prefs: DEFAULT_NOTIFICATION_PREFS,
      version: 0,
    });

    // 2. PUT creates version 1
    const nextPrefs = {
      v: 1 as const,
      muted: false,
      push: "mentions" as const,
      email: "all" as const,
      digest: true,
      zone: "Asia/Kolkata",
    };
    const putRes = await app.inject({
      method: "PUT",
      url: "/api/v1/notifications/prefs",
      headers: authHeaders(userId, "prefs-owner", {
        "content-type": "application/json",
        [IF_MATCH_HEADER]: "0",
      }),
      payload: { workspaceId, prefs: nextPrefs },
    });
    expect(putRes.statusCode).toBe(200);
    expect(NotificationPrefsResponse.parse(putRes.json())).toEqual({
      prefs: nextPrefs,
      version: 1,
    });

    // 3. Stale If-Match -> 409 STALE_VERSION
    const staleRes = await app.inject({
      method: "PUT",
      url: "/api/v1/notifications/prefs",
      headers: authHeaders(userId, "prefs-owner", {
        "content-type": "application/json",
        [IF_MATCH_HEADER]: "0",
      }),
      payload: { workspaceId, prefs: { ...nextPrefs, muted: true } },
    });
    expect(staleRes.statusCode).toBe(409);
    expect(ApiError.parse(staleRes.json()).error.code).toBe("STALE_VERSION");

    // 4. Invalid zone -> 400 VALIDATION_FAILED
    const badZoneRes = await app.inject({
      method: "PUT",
      url: "/api/v1/notifications/prefs",
      headers: authHeaders(userId, "prefs-owner", { "content-type": "application/json" }),
      payload: { workspaceId, prefs: { ...nextPrefs, zone: "x" } },
    });
    expect(badZoneRes.statusCode).toBe(400);
    expect(ApiError.parse(badZoneRes.json()).error.code).toBe("VALIDATION_FAILED");

    // 5. Non-member -> 404 NOT_FOUND
    const outsiderRes = await app.inject({
      method: "GET",
      url: `/api/v1/notifications/prefs?workspaceId=${workspaceId}`,
      headers: authHeaders(outsiderId, "prefs-outsider"),
    });
    expect(outsiderRes.statusCode).toBe(404);
    expect(ApiError.parse(outsiderRes.json()).error.code).toBe("NOT_FOUND");

    // 6. Agent actor -> 403 FORBIDDEN
    await expect(
      service.get(
        {
          actor: { kind: "agent", userId, clientId: "cli-1", scope: "read" },
          accountIndex: null,
          sessionId: null,
          clientMutationId: newId(),
          requestId: newId(),
          now: new Date(),
        },
        { workspaceId },
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("falls back to UTC in getEffectivePrefs when stored zone is unparseable", async () => {
    const other = await seedWorkspace(db);
    await db.orm.insert(notificationPrefs).values({
      workspaceId: other.workspaceId,
      userId: other.userId,
      config: { v: 1, muted: false, push: "all", email: "mentions", digest: true, zone: "Bad/Zone_999" } as never,
      version: 1,
      updatedAt: new Date(),
    });
    const effective = await getEffectivePrefs(db, {
      userId: other.userId,
      workspaceId: other.workspaceId,
    });
    expect(effective.zone).toBe("UTC");
    expect(effective.digest).toBe(true);
  });
});
