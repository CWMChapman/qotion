import {
  ACCOUNT_HEADER,
  ApiError,
  CommentId,
  DEFAULT_NOTIFICATION_PREFS,
  MarkReadResponse,
  MentionId,
  NotificationId,
  NotificationItem,
  NotificationList,
  PageId,
  TeamId,
  ThreadId,
  USER_HEADER,
  UserId,
  type WorkspaceId,
} from "@tn/core/contracts";
import { keyBetween } from "@tn/core/domain";
import { and, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp } from "../../../../test/harness/app.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { createFakeAuth } from "../../../../test/harness/fake-auth.ts";
import { expectRoutesDocumented } from "../../../../test/harness/openapi.ts";
import { runInTx } from "../../../db/tx.ts";
import { ctxPlugin } from "../../../http/ctx.ts";
import { securityPlugin } from "../../../http/security.ts";
import { newId } from "../../../ids.ts";
import type { BusMessage } from "../../../infra/bus/port.ts";
import { createPagesPort } from "../../content/index.ts";
import { pages } from "../../content/tables.ts";
import { getUsersByIds } from "../../identity/index.ts";
import { createWorkspaceAccess, getWorkspaceRow } from "../../workspaces/index.ts";
import { workspaceMembers } from "../../workspaces/tables.ts";
import { seedMember, seedWorkspace } from "../../workspaces/test-helpers.ts";
import { createRecipientAccess } from "../access/service.ts";
import { createNotificationPrefsService, prefsPlugin } from "../prefs/public.ts";
import { notifications, pageWatches } from "../tables.ts";
import { createEffectiveWatchers, createWatchesService, watchesPlugin } from "../watches/public.ts";
import { notificationsPurgeOrphansJob } from "./purge-orphans.ts";
import { getNotificationRowById, insertMany } from "./repo.ts";
import { inboxPlugin } from "./routes.ts";
import { createInboxService } from "./service.ts";

const APP_ORIGIN = "http://localhost:3000";
const db = getTestDb();
const auth = createFakeAuth();
const pagesPort = createPagesPort(db);
const access = createWorkspaceAccess({ orm: db.orm });
const recipientAccess = createRecipientAccess({ pages: pagesPort, workspaces: access });

const busMessages: BusMessage[] = [];
const bus = {
  publish: (msg: BusMessage) => {
    busMessages.push(msg);
  },
};

const deletedCommentIds = new Set<CommentId>();

const inboxService = createInboxService({
  pool: db.pool,
  orm: db.orm,
  bus,
  recipientAccess,
  getWorkspaceRow: (d, wsId) => getWorkspaceRow(d, wsId),
  async listMemberIds(d, wsId) {
    const rows = await d.orm
      .select({ userId: workspaceMembers.userId })
      .from(workspaceMembers)
      .where(eq(workspaceMembers.workspaceId, wsId));
    return rows.map((r) => UserId.parse(r.userId));
  },
  getUsersByIds: (_d, ids) => getUsersByIds(db, [...ids]),
  async getPagesMeta(d, { workspaceId, pageIds }) {
    if (pageIds.length === 0) return new Map();
    const rows = await d.orm
      .select({ id: pages.id, title: pages.title, collectionId: pages.collectionId })
      .from(pages)
      .where(and(eq(pages.workspaceId, workspaceId), inArray(pages.id, [...pageIds])));
    return new Map(rows.map((r) => [PageId.parse(r.id), { title: r.title, collectionId: r.collectionId }]));
  },
  async getCommentForNotification(_d, { commentId }) {
    if (deletedCommentIds.has(commentId)) return null;
    return {
      threadId: ThreadId.parse(newId()),
      pageId: PageId.parse(newId()),
      blockId: null,
      authorId: UserId.parse(newId()),
      mentionedUserIds: [],
      excerpt: "Comment excerpt",
    };
  },
  getBlockExcerpts: async () => new Map(),
  async getPropertySchemas() {
    return [];
  },
});

const prefsService = createNotificationPrefsService({ pool: db.pool, orm: db.orm });
const watchesService = createWatchesService({
  pool: db.pool,
  orm: db.orm,
  pages: pagesPort,
  workspaces: access,
  effectiveWatchers: createEffectiveWatchers({
    getPageCreator: async () => null,
    recentEditors: async () => [],
    recipientAccess,
  }),
});

let app: FastifyInstance;
let workspaceId: WorkspaceId;
let userA: UserId;
let userB: UserId;
let pageId: PageId;
let trashedPageId: PageId;

function authHeaders(uid: UserId, cookie: string, extra: Record<string, string> = {}) {
  return {
    cookie: `tn-fake=${cookie}`,
    [ACCOUNT_HEADER]: "0",
    [USER_HEADER]: uid,
    origin: APP_ORIGIN,
    ...extra,
  };
}

describe("notifications inbox, purge-orphans, and OpenAPI", () => {
  beforeAll(async () => {
    const ws = await seedWorkspace(db);
    workspaceId = ws.workspaceId;
    userA = ws.userId;
    userB = (await seedMember(db, { workspaceId })).userId;

    pageId = PageId.parse(newId());
    trashedPageId = PageId.parse(newId());
    const now = new Date("2026-12-09T10:00:00.000Z");

    await db.orm.insert(pages).values([
      {
        id: pageId,
        workspaceId,
        teamId: ws.teamId,
        parentType: "team",
        parentPageId: null,
        title: "Inbox Page",
        position: keyBetween(null, null),
        createdBy: userA,
        updatedBy: userA,
        updatedAt: now,
      },
      {
        id: trashedPageId,
        workspaceId,
        teamId: ws.teamId,
        parentType: "team",
        parentPageId: null,
        title: "Soon Trashed",
        position: keyBetween(null, null),
        createdBy: userA,
        updatedBy: userA,
        updatedAt: now,
      },
    ]);

    const [uA, uB] = await getUsersByIds(db, [userA, userB]);
    if (uA === undefined || uB === undefined) throw new Error("users missing");
    auth.addDevice("inbox-a", [uA]);
    auth.addDevice("inbox-b", [uB]);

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
            await a.register(prefsPlugin, { service: prefsService, access });
            await a.register(watchesPlugin, { service: watchesService, access, pages: pagesPort });
            await a.register(inboxPlugin, { service: inboxService, access, db });
          },
        },
      ],
    });
  });

  afterAll(async () => {
    await app.close();
    await closeTestDb();
  });

  it("enforces ownership, hides unreadable/deleted sources, paginates stably, and publishes scoped notices", async () => {
    const n1 = NotificationId.parse(newId());
    const n2 = NotificationId.parse(newId());
    const n3 = NotificationId.parse(newId());
    const nOtherUser = NotificationId.parse(newId());
    const nTrashedPage = NotificationId.parse(newId());
    const nDeletedComment = NotificationId.parse(newId());
    const deletedCommentId = CommentId.parse(newId());
    deletedCommentIds.add(deletedCommentId);

    const t1 = new Date("2026-12-09T10:01:00.000Z");
    const t2 = new Date("2026-12-09T10:02:00.000Z");
    const t3 = new Date("2026-12-09T10:03:00.000Z");

    await runInTx(db.pool, async (tx) => {
      await insertMany(tx, [
        {
          id: n1,
          workspaceId,
          userId: userA,
          pageId,
          type: "mention",
          payload: { v: 1, type: "mention", pageId, blockId: null, commentId: null, threadId: null, mentionId: MentionId.parse(newId()), actorId: userB },
          dedupeKey: `m:${n1}`,
          createdAt: t1,
        },
        {
          id: n2,
          workspaceId,
          userId: userA,
          pageId,
          type: "comment",
          payload: { v: 1, type: "comment", pageId, threadId: ThreadId.parse(newId()), commentId: CommentId.parse(newId()), blockId: null, actorId: userB },
          dedupeKey: `c:${n2}`,
          createdAt: t2,
        },
        {
          id: n3,
          workspaceId,
          userId: userA,
          pageId,
          type: "mention",
          payload: { v: 1, type: "mention", pageId, blockId: null, commentId: null, threadId: null, mentionId: MentionId.parse(newId()), actorId: null },
          dedupeKey: `m:${n3}`,
          createdAt: t3,
        },
        {
          id: nTrashedPage,
          workspaceId,
          userId: userA,
          pageId: trashedPageId,
          type: "mention",
          payload: { v: 1, type: "mention", pageId: trashedPageId, blockId: null, commentId: null, threadId: null, mentionId: MentionId.parse(newId()), actorId: userB },
          dedupeKey: `m:${nTrashedPage}`,
          createdAt: new Date("2026-12-09T10:04:00.000Z"),
        },
        {
          id: nDeletedComment,
          workspaceId,
          userId: userA,
          pageId,
          type: "comment",
          payload: { v: 1, type: "comment", pageId, threadId: ThreadId.parse(newId()), commentId: deletedCommentId, blockId: null, actorId: userB },
          dedupeKey: `c:${nDeletedComment}`,
          createdAt: new Date("2026-12-09T10:05:00.000Z"),
        },
        {
          id: nOtherUser,
          workspaceId,
          userId: userB,
          pageId,
          type: "mention",
          payload: { v: 1, type: "mention", pageId, blockId: null, commentId: null, threadId: null, mentionId: MentionId.parse(newId()), actorId: userA },
          dedupeKey: `m:${nOtherUser}`,
          createdAt: t3,
        },
      ]);
    });

    // Trash `trashedPageId` after notification creation.
    await db.orm
      .update(pages)
      .set({ trashedAt: new Date("2026-12-09T10:06:00.000Z") })
      .where(eq(pages.id, trashedPageId));

    // Another user's notification by id -> 404 (same body shape as unknown id).
    const foreignGet = await app.inject({
      method: "GET",
      url: `/api/v1/notifications/${nOtherUser}`,
      headers: authHeaders(userA, "inbox-a"),
    });
    const unknownGet = await app.inject({
      method: "GET",
      url: `/api/v1/notifications/${newId()}`,
      headers: authHeaders(userA, "inbox-a"),
    });
    expect(foreignGet.statusCode).toBe(404);
    expect(unknownGet.statusCode).toBe(404);
    expect(ApiError.parse(foreignGet.json()).error.code).toBe("NOT_FOUND");
    expect(ApiError.parse(unknownGet.json()).error.code).toBe("NOT_FOUND");

    // Deleted comment and trashed page notifications -> 404 by id and omitted from list.
    expect(
      (await app.inject({ method: "GET", url: `/api/v1/notifications/${nTrashedPage}`, headers: authHeaders(userA, "inbox-a") })).statusCode,
    ).toBe(404);
    expect(
      (await app.inject({ method: "GET", url: `/api/v1/notifications/${nDeletedComment}`, headers: authHeaders(userA, "inbox-a") })).statusCode,
    ).toBe(404);

    // Cursor pagination: limit 2 -> [n3, n2], then nextCursor -> [n1].
    const page1Res = await app.inject({
      method: "GET",
      url: `/api/v1/notifications?workspaceId=${workspaceId}&limit=2`,
      headers: authHeaders(userA, "inbox-a"),
    });
    expect(page1Res.statusCode).toBe(200);
    const page1 = NotificationList.parse(page1Res.json());
    expect(page1.items.map((i) => i.id)).toEqual([n3, n2]);
    expect(page1.unreadCount).toBe(3);
    expect(page1.nextCursor).not.toBeNull();

    const page2Res = await app.inject({
      method: "GET",
      url: `/api/v1/notifications?workspaceId=${workspaceId}&limit=2&cursor=${encodeURIComponent(page1.nextCursor ?? "")}`,
      headers: authHeaders(userA, "inbox-a"),
    });
    expect(page2Res.statusCode).toBe(200);
    const page2 = NotificationList.parse(page2Res.json());
    expect(page2.items.map((i) => i.id)).toEqual([n1]);
    expect(page2.nextCursor).toBeNull();

    // Mark-read with foreign id -> userB's read_at unchanged, notice lists only own ids.
    busMessages.length = 0;
    const markRes = await app.inject({
      method: "POST",
      url: "/api/v1/notifications/read",
      headers: authHeaders(userA, "inbox-a", { "content-type": "application/json" }),
      payload: { workspaceId, ids: [n1, nOtherUser] },
    });
    expect(markRes.statusCode).toBe(200);
    expect(MarkReadResponse.parse(markRes.json()).unreadCount).toBe(2);

    const otherRow = await getNotificationRowById({ orm: db.orm, workspaceId }, { id: nOtherUser, userId: userB });
    expect(otherRow?.readAt).toBeNull();
    expect(busMessages).toHaveLength(1);
    expect(busMessages[0]).toMatchObject({
      kind: "notice",
      notice: "notification.read",
      recipientUserId: userA,
      ids: [n1],
    });

    // Mark-all-read -> unreadCount 0 + notice with ids: "all".
    busMessages.length = 0;
    const markAllRes = await app.inject({
      method: "POST",
      url: "/api/v1/notifications/read",
      headers: authHeaders(userA, "inbox-a", { "content-type": "application/json" }),
      payload: { workspaceId, all: true },
    });
    expect(markAllRes.statusCode).toBe(200);
    expect(MarkReadResponse.parse(markAllRes.json())).toEqual({ unreadCount: 0 });
    expect(busMessages[0]).toMatchObject({
      kind: "notice",
      notice: "notification.read",
      recipientUserId: userA,
      ids: "all",
      unreadCount: 0,
    });

    // Removed member calls GET /notifications/:id for a notification they own -> 404 (same body as unknown id).
    await db.orm
      .delete(workspaceMembers)
      .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userB)));
    const removedRes = await app.inject({
      method: "GET",
      url: `/api/v1/notifications/${nOtherUser}`,
      headers: authHeaders(userB, "inbox-b"),
    });
    expect(removedRes.statusCode).toBe(404);
    expect(ApiError.parse(removedRes.json()).error.code).toBe("NOT_FOUND");
  });

  it("notificationsPurgeOrphansJob removes rows of a hard-deleted page only", async () => {
    const missingPageId = PageId.parse(newId());
    const orphanNotifId = NotificationId.parse(newId());
    const aliveNotifId = NotificationId.parse(newId());
    const noPageNotifId = NotificationId.parse(newId());

    await runInTx(db.pool, async (tx) => {
      await insertMany(tx, [
        {
          id: orphanNotifId,
          workspaceId,
          userId: userA,
          pageId: missingPageId,
          type: "mention",
          payload: { v: 1, type: "mention", pageId: missingPageId, blockId: null, commentId: null, threadId: null, mentionId: MentionId.parse(newId()), actorId: null },
          dedupeKey: `orphan:${orphanNotifId}`,
        },
        {
          id: aliveNotifId,
          workspaceId,
          userId: userA,
          pageId,
          type: "mention",
          payload: { v: 1, type: "mention", pageId, blockId: null, commentId: null, threadId: null, mentionId: MentionId.parse(newId()), actorId: null },
          dedupeKey: `alive:${aliveNotifId}`,
        },
        {
          id: noPageNotifId,
          workspaceId,
          userId: userA,
          pageId: null,
          teamId: TeamId.parse(newId()),
          type: "team_added",
          payload: { v: 1, type: "mention", pageId, blockId: null, commentId: null, threadId: null, mentionId: MentionId.parse(newId()), actorId: null },
          dedupeKey: `team:${noPageNotifId}`,
        },
      ]);
    });
    await db.orm.insert(pageWatches).values([
      { workspaceId, userId: userA, pageId: missingPageId, state: "watch" },
      { workspaceId, userId: userA, pageId, state: "watch" },
    ]);

    const purge = notificationsPurgeOrphansJob({ db, pages: pagesPort });
    await purge();

    const remainingNotifs = await db.orm
      .select({ id: notifications.id })
      .from(notifications)
      .where(inArray(notifications.id, [orphanNotifId, aliveNotifId, noPageNotifId]));
    expect(remainingNotifs.map((r) => r.id).sort()).toEqual([aliveNotifId, noPageNotifId].sort());

    const remainingWatches = await db.orm
      .select({ pageId: pageWatches.pageId })
      .from(pageWatches)
      .where(and(eq(pageWatches.workspaceId, workspaceId), eq(pageWatches.userId, userA)));
    expect(remainingWatches.map((r) => r.pageId)).toEqual([pageId]);
  });

  describe("archiveNotifications", () => {
    it("archives by id, read or all: leaves the inbox and badge, lists under archived, notifies own tabs", async () => {
      const { userId: user } = await seedMember(db, { workspaceId });
      const [u] = await getUsersByIds(db, [user]);
      if (u === undefined) throw new Error("user missing");
      auth.addDevice("inbox-c", [u]);
      const [first, second, third] = [NotificationId.parse(newId()), NotificationId.parse(newId()), NotificationId.parse(newId())];
      await runInTx(db.pool, (tx) =>
        insertMany(
          tx,
          [first, second, third].map((id, i) => ({
            id,
            workspaceId,
            userId: user,
            pageId,
            type: "mention" as const,
            payload: { v: 1 as const, type: "mention" as const, pageId, blockId: null, commentId: null, threadId: null, mentionId: MentionId.parse(newId()), actorId: userA },
            dedupeKey: `a:${id}`,
            createdAt: new Date(`2026-12-09T10:1${i}:00.000Z`),
          })),
        ),
      );
      const post = (url: string, payload: Record<string, unknown>) =>
        app.inject({ method: "POST", url, headers: authHeaders(user, "inbox-c", { "content-type": "application/json" }), payload });
      const list = async (query = "") => {
        const res = await app.inject({ method: "GET", url: `/api/v1/notifications?workspaceId=${workspaceId}${query}`, headers: authHeaders(user, "inbox-c") });
        const body = NotificationList.parse(res.json());
        return { ids: body.items.map((i) => i.id), unread: body.unreadCount };
      };

      busMessages.length = 0;
      const byId = await post("/api/v1/notifications/archive", { workspaceId, ids: [third] });
      expect(byId.json()).toEqual({ unreadCount: 2 });
      expect(busMessages).toEqual([expect.objectContaining({ notice: "notification.removed", recipientUserId: user, ids: [third], unreadCount: 2 })]);
      expect(await list()).toEqual({ ids: [second, first], unread: 2 });
      expect(await list("&unreadOnly=true")).toEqual({ ids: [second, first], unread: 2 });
      expect(await list("&archived=true")).toEqual({ ids: [third], unread: 2 });

      await post("/api/v1/notifications/read", { workspaceId, ids: [first] });
      expect((await post("/api/v1/notifications/archive", { workspaceId, read: true })).json()).toEqual({ unreadCount: 1 });
      expect(await list()).toEqual({ ids: [second], unread: 1 });

      expect((await post("/api/v1/notifications/archive", { workspaceId, all: true })).json()).toEqual({ unreadCount: 0 });
      expect(await list()).toEqual({ ids: [], unread: 0 });
      expect(await list("&archived=true")).toEqual({ ids: [third, second, first], unread: 0 });

      expect((await post("/api/v1/notifications/archive", { workspaceId })).statusCode).toBe(400);
      expect((await post("/api/v1/notifications/archive", { workspaceId, all: true, read: true })).statusCode).toBe(400);
    });
  });

  it("documents all registered /api/v1/notifications routes strictly and validates happy/error shapes", async () => {
    expectRoutesDocumented(app, "/api/v1/notifications", { strict: true });

    const prefsRes = await app.inject({
      method: "GET",
      url: `/api/v1/notifications/prefs?workspaceId=${workspaceId}`,
      headers: authHeaders(userA, "inbox-a"),
    });
    expect(prefsRes.statusCode).toBe(200);
    expect(prefsRes.json()).toMatchObject({ prefs: DEFAULT_NOTIFICATION_PREFS });

    const badReadRes = await app.inject({
      method: "POST",
      url: "/api/v1/notifications/read",
      headers: authHeaders(userA, "inbox-a", { "content-type": "application/json" }),
      payload: { workspaceId },
    });
    expect(badReadRes.statusCode).toBe(400);
    expect(ApiError.parse(badReadRes.json()).error.code).toBe("VALIDATION_FAILED");

    // Happy GET /notifications/:id
    const listRes = await app.inject({
      method: "GET",
      url: `/api/v1/notifications?workspaceId=${workspaceId}`,
      headers: authHeaders(userA, "inbox-a"),
    });
    expect(listRes.statusCode).toBe(200);
    const firstId = NotificationList.parse(listRes.json()).items[0]?.id;
    expect(firstId).toBeDefined();
    const itemRes = await app.inject({
      method: "GET",
      url: `/api/v1/notifications/${firstId}`,
      headers: authHeaders(userA, "inbox-a"),
    });
    expect(itemRes.statusCode).toBe(200);
    NotificationItem.parse(itemRes.json());
  });
});
