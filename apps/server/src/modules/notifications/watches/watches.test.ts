import {
  ACCOUNT_HEADER,
  ApiError,
  PageId,
  USER_HEADER,
  UserId,
  WatchResponse,
  type WorkspaceId,
} from "@tn/core/contracts";
import { keyBetween } from "@tn/core/domain";
import { and, eq, gte } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp } from "../../../../test/harness/app.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { createFakeAuth } from "../../../../test/harness/fake-auth.ts";
import { activity } from "../../../db/tables.ts";
import { ctxPlugin } from "../../../http/ctx.ts";
import { securityPlugin } from "../../../http/security.ts";
import { newId } from "../../../ids.ts";
import { createPagesPort } from "../../content/index.ts";
import { pageEditors, pages } from "../../content/tables.ts";
import { getUsersByIds } from "../../identity/index.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { createWorkspaceAccess } from "../../workspaces/index.ts";
import { seedMember, seedTeam, seedWorkspace } from "../../workspaces/test-helpers.ts";
import { createRecipientAccess } from "../access/service.ts";
import { pageWatches } from "../tables.ts";
import { watchesPlugin } from "./routes.ts";
import { createEffectiveWatchers, createWatchesService } from "./service.ts";

const APP_ORIGIN = "http://localhost:3000";
const NOW = new Date("2026-12-09T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

const db = getTestDb();
const auth = createFakeAuth();
const pagesPort = createPagesPort(db);
const access = createWorkspaceAccess({ orm: db.orm });
const recipientAccess = createRecipientAccess({ pages: pagesPort, workspaces: access });

const effectiveWatchers = createEffectiveWatchers({
  async getPageCreator(d, { workspaceId, pageId }) {
    const [row] = await d.orm
      .select({ createdBy: pages.createdBy })
      .from(pages)
      .where(and(eq(pages.workspaceId, workspaceId), eq(pages.id, pageId)))
      .limit(1);
    return row === undefined ? null : UserId.parse(row.createdBy);
  },
  async recentEditors(d, { workspaceId, pageId, since }) {
    const rows = await d.orm
      .select({ userId: pageEditors.userId, lastAt: pageEditors.lastAt })
      .from(pageEditors)
      .where(
        and(
          eq(pageEditors.workspaceId, workspaceId),
          eq(pageEditors.pageId, pageId),
          gte(pageEditors.lastAt, since),
        ),
      );
    return rows.map((r) => ({ userId: UserId.parse(r.userId), lastAt: r.lastAt }));
  },
  recipientAccess,
});

const watchesService = createWatchesService({
  pool: db.pool,
  orm: db.orm,
  pages: pagesPort,
  workspaces: access,
  effectiveWatchers,
});

let app: FastifyInstance;
let workspaceId: WorkspaceId;
let ownerId: UserId;
let memberId: UserId;
let outsiderId: UserId;
let pageId: PageId;
let otherWsPageId: PageId;
let privatePageId: PageId;

function authHeaders(uid: UserId, cookie: string, extra: Record<string, string> = {}) {
  return {
    cookie: `tn-fake=${cookie}`,
    [ACCOUNT_HEADER]: "0",
    [USER_HEADER]: uid,
    origin: APP_ORIGIN,
    ...extra,
  };
}

describe("notifications watches (and HTTP)", () => {
  beforeAll(async () => {
    const ws = await seedWorkspace(db);
    workspaceId = ws.workspaceId;
    ownerId = ws.userId;
    const member = await seedMember(db, { workspaceId });
    memberId = member.userId;
    const outsider = await seedUser(db, {
      email: `watch-out-${newId().slice(-8)}@example.test`,
      name: "Outsider",
    });
    outsiderId = outsider.id;
    const privateTeamId = await seedTeam(db, {
      workspaceId,
      name: "Private",
      visibility: "private",
    });

    const otherWs = await seedWorkspace(db);
    pageId = PageId.parse(newId());
    privatePageId = PageId.parse(newId());
    otherWsPageId = PageId.parse(newId());

    await db.orm.insert(pages).values([
      {
        id: pageId,
        workspaceId,
        teamId: ws.teamId,
        parentType: "team",
        parentPageId: null,
        title: "Watched Page",
        position: keyBetween(null, null),
        createdBy: ownerId,
        updatedBy: ownerId,
        updatedAt: NOW,
      },
      {
        id: privatePageId,
        workspaceId,
        teamId: privateTeamId,
        parentType: "team",
        parentPageId: null,
        title: "Secret Page",
        position: keyBetween(null, null),
        createdBy: ownerId,
        updatedBy: ownerId,
        updatedAt: NOW,
      },
      {
        id: otherWsPageId,
        workspaceId: otherWs.workspaceId,
        teamId: otherWs.teamId,
        parentType: "team",
        parentPageId: null,
        title: "Foreign Page",
        position: keyBetween(null, null),
        createdBy: otherWs.userId,
        updatedBy: otherWs.userId,
        updatedAt: NOW,
      },
    ]);

    const [ownerUser, memberUser] = await getUsersByIds(db, [ownerId, memberId]);
    if (ownerUser === undefined || memberUser === undefined) throw new Error("users missing");
    auth.addDevice("w-owner", [ownerUser]);
    auth.addDevice("w-member", [memberUser]);
    auth.addDevice("w-outsider", [outsider]);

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
            await a.register(watchesPlugin, { service: watchesService, access, pages: pagesPort });
          },
        },
      ],
    });
  });

  afterAll(async () => {
    await app.close();
    await closeTestDb();
  });

  it("effectiveWatchers includes creator, recent actor, recent body editor, watch row; excludes mute, stale editor, and non-readers", async () => {
    const recentActor = await seedMember(db, { workspaceId });
    const recentBodyEditor = await seedMember(db, { workspaceId });
    const staleBodyEditor = await seedMember(db, { workspaceId });
    const explicitWatcher = await seedMember(db, { workspaceId });
    const mutedActor = await seedMember(db, { workspaceId });
    const nonReader = await seedUser(db, {
      email: `nonreader-${newId().slice(-8)}@example.test`,
      name: "NonReader",
    });

    const recentAt = new Date(NOW.getTime() - 5 * DAY_MS);
    const staleAt = new Date(NOW.getTime() - 31 * DAY_MS);

    await db.orm.insert(activity).values([
      {
        id: newId(),
        seq: 1,
        workspaceId,
        actorId: recentActor.userId,
        actorKind: "user",
        clientMutationId: newId(),
        verb: "page.update",
        targetType: "page",
        targetId: pageId,
        requestId: newId(),
        at: recentAt,
      },
      {
        id: newId(),
        seq: 2,
        workspaceId,
        actorId: mutedActor.userId,
        actorKind: "user",
        clientMutationId: newId(),
        verb: "page.update",
        targetType: "page",
        targetId: pageId,
        requestId: newId(),
        at: recentAt,
      },
    ]);

    await db.orm.insert(pageEditors).values([
      { workspaceId, pageId, userId: recentBodyEditor.userId, lastAt: recentAt },
      { workspaceId, pageId, userId: staleBodyEditor.userId, lastAt: staleAt },
    ]);

    await db.orm.insert(pageWatches).values([
      { workspaceId, userId: explicitWatcher.userId, pageId, state: "watch", createdAt: NOW, updatedAt: NOW },
      { workspaceId, userId: nonReader.id, pageId, state: "watch", createdAt: NOW, updatedAt: NOW },
      { workspaceId, userId: mutedActor.userId, pageId, state: "mute", createdAt: NOW, updatedAt: NOW },
    ]);

    const watchers = await effectiveWatchers(db, { workspaceId, pageId, now: NOW });
    expect(new Set(watchers)).toEqual(
      new Set([ownerId, recentActor.userId, recentBodyEditor.userId, explicitWatcher.userId]),
    );
  });

  it("GET/PUT /watches/:pageId toggles watch/mute/default and rejects foreign workspace or non-reader with 404", async () => {
    const getDefault = await app.inject({
      method: "GET",
      url: `/api/v1/notifications/watches/${pageId}`,
      headers: authHeaders(memberId, "w-member"),
    });
    expect(getDefault.statusCode).toBe(200);
    expect(WatchResponse.parse(getDefault.json())).toEqual({ state: "default", watching: false });

    const putWatch = await app.inject({
      method: "PUT",
      url: `/api/v1/notifications/watches/${pageId}`,
      headers: authHeaders(memberId, "w-member", { "content-type": "application/json" }),
      payload: { state: "watch" },
    });
    expect(putWatch.statusCode).toBe(200);
    expect(WatchResponse.parse(putWatch.json())).toEqual({ state: "watch", watching: true });

    const putMute = await app.inject({
      method: "PUT",
      url: `/api/v1/notifications/watches/${pageId}`,
      headers: authHeaders(ownerId, "w-owner", { "content-type": "application/json" }),
      payload: { state: "mute" },
    });
    expect(putMute.statusCode).toBe(200);
    expect(WatchResponse.parse(putMute.json())).toEqual({ state: "mute", watching: false });

    const putDefault = await app.inject({
      method: "PUT",
      url: `/api/v1/notifications/watches/${pageId}`,
      headers: authHeaders(ownerId, "w-owner", { "content-type": "application/json" }),
      payload: { state: "default" },
    });
    expect(putDefault.statusCode).toBe(200);
    expect(WatchResponse.parse(putDefault.json())).toEqual({ state: "default", watching: true });

    // Trashed page: GET still answers, PUT does not.
    await db.orm.update(pages).set({ trashedAt: NOW }).where(eq(pages.id, pageId));
    const trashedGet = await app.inject({
      method: "GET",
      url: `/api/v1/notifications/watches/${pageId}`,
      headers: authHeaders(memberId, "w-member"),
    });
    const trashedPut = await app.inject({
      method: "PUT",
      url: `/api/v1/notifications/watches/${pageId}`,
      headers: authHeaders(memberId, "w-member", { "content-type": "application/json" }),
      payload: { state: "mute" },
    });
    await db.orm.update(pages).set({ trashedAt: null }).where(eq(pages.id, pageId));
    expect(trashedGet.statusCode).toBe(200);
    expect(WatchResponse.parse(trashedGet.json()).state).toBe("watch");
    expect(trashedPut.statusCode).toBe(404);

    // Page of another workspace -> 404
    const foreignRes = await app.inject({
      method: "GET",
      url: `/api/v1/notifications/watches/${otherWsPageId}`,
      headers: authHeaders(ownerId, "w-owner"),
    });
    expect(foreignRes.statusCode).toBe(404);
    expect(ApiError.parse(foreignRes.json()).error.code).toBe("NOT_FOUND");

    // Non-member -> 404
    const outsiderRes = await app.inject({
      method: "PUT",
      url: `/api/v1/notifications/watches/${pageId}`,
      headers: authHeaders(outsiderId, "w-outsider", { "content-type": "application/json" }),
      payload: { state: "watch" },
    });
    expect(outsiderRes.statusCode).toBe(404);

    // Private team outsider -> 404
    const privateRes = await app.inject({
      method: "GET",
      url: `/api/v1/notifications/watches/${privatePageId}`,
      headers: authHeaders(memberId, "w-member"),
    });
    expect(privateRes.statusCode).toBe(404);
  });
});
