import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import {
  CommentId,
  NotificationId,
  PageId,
  PROTOCOL,
  TeamId,
  ThreadId,
  UserId,
  WorkspaceId,
  storedCommentCreated,
  storedPageUpdated,
} from "@tn/core/contracts";
import { buildTestApp } from "../../../test/harness/app.ts";
import { FIXED_NOW } from "../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import { createFakeAuth } from "../../../test/harness/fake-auth.ts";
import { startTestServer } from "../../../test/harness/server.ts";
import * as activityReplay from "../../db/activity-replay.ts";
import type { ServiceCtx } from "../../db/ctx.ts";
import { withWrite, type WriteDeps } from "../../db/withWrite.ts";
import { createInProcessBus } from "../../infra/bus/inprocess.ts";
import { noticeCreated, noticeRead, noticeWorkspaceUpdated } from "../../infra/bus/notices.ts";
import type { Bus, BusMessage } from "../../infra/bus/port.ts";
import type { Jobs } from "../../infra/jobs/port.ts";
import { createWorkspaceAccess } from "../../modules/workspaces/index.ts";
import { rateLimitPlugin } from "../rate-limit.ts";
import { securityPlugin } from "../security.ts";
import { createWsHub } from "../ws.ts";

const NOOP_JOBS: Jobs = {
  enqueue: () => Promise.resolve(),
  register: () => Promise.resolve(),
  schedule: () => Promise.resolve(),
  start: () => Promise.resolve(),
  stop: () => Promise.resolve(),
};

async function seedWorld() {
  const db = getTestDb();
  const userA = UserId.parse(randomUUID());
  const userB = UserId.parse(randomUUID());
  const workspaceId = WorkspaceId.parse(randomUUID());
  const openTeam = TeamId.parse(randomUUID());
  const privTeam = TeamId.parse(randomUUID());

  await db.pool.query(
    `INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, 'Alice', $2, true), ($3, 'Bob', $4, true)`,
    [userA, `${userA}@test.local`, userB, `${userB}@test.local`],
  );
  await db.pool.query(`INSERT INTO workspaces (id, slug, name, kind, created_by) VALUES ($1, $2, 'WS', 'shared', $3)`, [
    workspaceId,
    `ws-${workspaceId}`,
    userA,
  ]);
  await db.pool.query(
    `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'owner'), ($1, $3, 'member')`,
    [workspaceId, userA, userB],
  );
  await db.pool.query(
    `INSERT INTO teams (id, workspace_id, name, visibility, is_default, position, created_by)
     VALUES ($1, $2, 'Open', 'open', true, 'a0', $3), ($4, $2, 'Secret', 'private', false, 'a1', $3)`,
    [openTeam, workspaceId, userA, privTeam],
  );
  await db.pool.query(
    `INSERT INTO team_members (workspace_id, team_id, user_id, role) VALUES ($1, $2, $3, 'owner'), ($1, $4, $3, 'owner')`,
    [workspaceId, openTeam, userA, privTeam],
  );
  return { userA, userB, workspaceId, openTeam, privTeam };
}

function makeCtx(workspaceId: WorkspaceId, userId: UserId, clientMutationId: string): ServiceCtx {
  return {
    actor: { kind: "user", userId },
    accountIndex: 0,
    sessionId: "s1",
    requestId: "req-1",
    clientMutationId,
    now: FIXED_NOW,
    workspaceId,
  };
}

async function createTestHarness(bus: Bus = createInProcessBus()) {
  const db = getTestDb();
  const auth = createFakeAuth();
  const access = createWorkspaceAccess({ orm: db.orm });
  const hub = createWsHub({
    db,
    auth,
    bus,
    access,
    env: { realtimeMaxSocketsPerUser: 20 },
    now: () => FIXED_NOW,
  });
  const app = await buildTestApp({
    plugins: [
      {
        plugin: securityPlugin as never,
        opts: { appOrigin: "http://127.0.0.1:0", webMode: "off", nodeEnv: "test", scriptHashes: [], hmr: null },
      },
      { plugin: rateLimitPlugin as never, opts: { buckets: { realtime: { max: 1000, windowMs: 60_000, keyBy: "ip" } } } },
      { plugin: hub.wsPlugin },
    ],
  });
  const server = await startTestServer(app);
  const writeDeps: WriteDeps = { pool: db.pool, jobs: NOOP_JOBS, bus, newId: () => randomUUID(), afterActivity: [] };

  return {
    db,
    auth,
    bus,
    hub,
    server,
    writeDeps,
    close: async () => {
      await server.close();
      await bus.close();
    },
  };
}

function connectWs(wsUrl: string, opts: { account: number; user: string; cookie: string; origin: string }): WebSocket {
  const qs = new URLSearchParams({ account: String(opts.account), user: opts.user });
  return new WebSocket(`${wsUrl}/ws?${qs.toString()}`, {
    headers: { cookie: `tn-fake=${opts.cookie}`, origin: opts.origin },
  });
}

function createMsgQueue(ws: WebSocket) {
  const queue: unknown[] = [];
  const waiters: Array<(msg: unknown) => void> = [];
  ws.on("message", (data) => {
    const parsed: unknown = JSON.parse(data.toString());
    const waiter = waiters.shift();
    if (waiter !== undefined) waiter(parsed);
    else queue.push(parsed);
  });
  return {
    next(): Promise<unknown> {
      const queued = queue.shift();
      if (queued !== undefined) return Promise.resolve(queued);
      return new Promise((resolve, reject) => {
        waiters.push(resolve);
        ws.once("close", (code) => reject(new Error(`ws closed (${code}) before message`)));
      });
    },
  };
}

function waitForOpen(ws: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", (err) => reject(err));
  });
}

async function openAndJoin(opts: {
  wsUrl: string;
  origin: string;
  userId: UserId;
  cookie: string;
  workspaceId: WorkspaceId;
  since?: number | null;
  epoch?: string | null;
}) {
  const ws = connectWs(opts.wsUrl, { account: 0, user: opts.userId, cookie: opts.cookie, origin: opts.origin });
  const q = createMsgQueue(ws);
  await waitForOpen(ws);
  ws.send(
    JSON.stringify({
      type: "hello",
      protocol: PROTOCOL,
      workspaceId: opts.workspaceId,
      since: opts.since ?? null,
      epoch: opts.epoch ?? null,
    }),
  );
  return { ws, q };
}

describe("/ws notices & comment events integration", () => {
  afterAll(async () => {
    await closeTestDb();
  });

  it("user-targeted notices, workspace isolation, no recipientUserId on wire, fail-closed unknown kind & null teamId, no readActivityBySeq", async () => {
    const h = await createTestHarness();
    const readSpy = vi.spyOn(activityReplay, "readActivityBySeq");
    try {
      const { userA, userB, workspaceId, openTeam } = await seedWorld();
      const otherWs = WorkspaceId.parse(randomUUID());
      h.auth.addDevice("dev-a", [{ id: userA, email: `${userA}@test.local`, name: "Alice", image: null }]);
      h.auth.addDevice("dev-b", [{ id: userB, email: `${userB}@test.local`, name: "Bob", image: null }]);

      const a1 = await openAndJoin({ wsUrl: h.server.wsUrl, origin: h.server.origin, userId: userA, cookie: "dev-a", workspaceId });
      const a2 = await openAndJoin({ wsUrl: h.server.wsUrl, origin: h.server.origin, userId: userA, cookie: "dev-a", workspaceId });
      const b1 = await openAndJoin({ wsUrl: h.server.wsUrl, origin: h.server.origin, userId: userB, cookie: "dev-b", workspaceId });
      expect(await a1.q.next()).toMatchObject({ type: "caught_up" });
      expect(await a2.q.next()).toMatchObject({ type: "caught_up" });
      expect(await b1.q.next()).toMatchObject({ type: "caught_up" });
      readSpy.mockClear();

      // Notice for A reaches A's 2 sockets, not B's, and strips recipientUserId.
      const notifId = NotificationId.parse(randomUUID());
      h.bus.publish(noticeCreated({ id: notifId, workspaceId, userId: userA }));
      const msgA1 = (await a1.q.next()) as Record<string, unknown>;
      const msgA2 = (await a2.q.next()) as Record<string, unknown>;
      expect(msgA1).toEqual({
        type: "notice",
        notice: "notification.created",
        workspaceId,
        notificationId: notifId,
      });
      expect(msgA2).toEqual(msgA1);
      expect("recipientUserId" in msgA1).toBe(false);
      expect(readSpy).not.toHaveBeenCalled();

      // Notice for another workspace is not delivered to A or B.
      h.bus.publish(noticeCreated({ id: notifId, workspaceId: otherWs, userId: userA }));
      // Unknown bus kind is dropped without calling readActivityBySeq.
      h.bus.publish({
        kind: "bogus",
        workspaceId,
        seq: 999,
      } as unknown as BusMessage);
      expect(readSpy).not.toHaveBeenCalled();

      // Activity row with null teamId is delivered to nobody.
      const pageId = PageId.parse(randomUUID());
      await withWrite(h.writeDeps, makeCtx(workspaceId, userA, "m-null-team"), {
        intent: { verb: "page.updated", targetType: "page", targetId: pageId },
        run: async () => ({
          result: null,
          activity: {
            verb: "page.updated",
            targetType: "page",
            targetId: pageId,
          },
        }),
        replay: async () => null,
      });

      // Send a notice for B so we prove none of the above leaked to B before this.
      const notifB = NotificationId.parse(randomUUID());
      h.bus.publish(noticeRead({ workspaceId, userId: userB, ids: [notifB], unreadCount: 1 }));
      const msgB = (await b1.q.next()) as Record<string, unknown>;
      expect(msgB).toEqual({
        type: "notice",
        notice: "notification.read",
        workspaceId,
        ids: [notifB],
        unreadCount: 1,
      });
      expect("recipientUserId" in msgB).toBe(false);

      // A workspace rename has no recipient: every member's socket in the workspace hears it.
      h.bus.publish(noticeWorkspaceUpdated(otherWs));
      h.bus.publish(noticeWorkspaceUpdated(workspaceId));
      const renamed = { type: "notice", notice: "workspace.updated", workspaceId };
      expect(await b1.q.next()).toEqual(renamed);
      expect(await a1.q.next()).toEqual(renamed);
      expect(await a2.q.next()).toEqual(renamed);

      // And a normal open-team event reaches A1 after all skipped messages (confirming nothing else queued on A1).
      await withWrite(h.writeDeps, makeCtx(workspaceId, userA, "m-open"), {
        intent: { verb: "page.updated", targetType: "page", targetId: pageId },
        run: async () => ({
          result: null,
          activity: {
            verb: "page.updated",
            targetType: "page",
            targetId: pageId,
            teamId: openTeam,
            event: storedPageUpdated(openTeam, { pageId, version: 1, changed: { title: "Open" } }),
          },
        }),
        replay: async () => null,
      });
      expect(await a1.q.next()).toMatchObject({ type: "event", event: "page.updated", pageId });

      a1.ws.close();
      a2.ws.close();
      b1.ws.close();
    } finally {
      readSpy.mockRestore();
      await h.close();
    }
  });

  it("private-team comment.created is delivered live to team member and withheld live + on replay from non-member", async () => {
    const h = await createTestHarness();
    try {
      const { userA, userB, workspaceId, openTeam, privTeam } = await seedWorld();
      h.auth.addDevice("dev-a", [{ id: userA, email: `${userA}@test.local`, name: "Alice", image: null }]);
      h.auth.addDevice("dev-b", [{ id: userB, email: `${userB}@test.local`, name: "Bob", image: null }]);

      const a = await openAndJoin({ wsUrl: h.server.wsUrl, origin: h.server.origin, userId: userA, cookie: "dev-a", workspaceId });
      const b = await openAndJoin({ wsUrl: h.server.wsUrl, origin: h.server.origin, userId: userB, cookie: "dev-b", workspaceId });
      const aCaught = (await a.q.next()) as { seq: number; epoch: string };
      const bCaught = (await b.q.next()) as { seq: number; epoch: string };

      const pageId = PageId.parse(randomUUID());
      const threadId = ThreadId.parse(randomUUID());
      const commentId = CommentId.parse(randomUUID());
      await withWrite(h.writeDeps, makeCtx(workspaceId, userA, "m-priv-comment"), {
        intent: { verb: "comment.created", targetType: "comment", targetId: commentId },
        run: async () => ({
          result: null,
          activity: {
            verb: "comment.created",
            targetType: "comment",
            targetId: commentId,
            teamId: privTeam,
            event: storedCommentCreated({ teamId: privTeam, pageId, threadId, commentId, blockId: "blk-1" }),
          },
        }),
        replay: async () => null,
      });

      expect(await a.q.next()).toMatchObject({
        type: "event",
        event: "comment.created",
        teamId: privTeam,
        pageId,
        threadId,
        commentId,
        blockId: "blk-1",
      });

      // Open-team event next: proves B did NOT receive the private comment.created live.
      const openPage = PageId.parse(randomUUID());
      await withWrite(h.writeDeps, makeCtx(workspaceId, userA, "m-open-after"), {
        intent: { verb: "page.updated", targetType: "page", targetId: openPage },
        run: async () => ({
          result: null,
          activity: {
            verb: "page.updated",
            targetType: "page",
            targetId: openPage,
            teamId: openTeam,
            event: storedPageUpdated(openTeam, { pageId: openPage, version: 1, changed: { title: "Visible" } }),
          },
        }),
        replay: async () => null,
      });
      expect(await b.q.next()).toMatchObject({ type: "event", event: "page.updated", pageId: openPage });

      // Replay for B from before the private comment must also omit comment.created.
      b.ws.close();
      const bReplay = await openAndJoin({
        wsUrl: h.server.wsUrl,
        origin: h.server.origin,
        userId: userB,
        cookie: "dev-b",
        workspaceId,
        since: bCaught.seq,
        epoch: bCaught.epoch,
      });
      expect(await bReplay.q.next()).toMatchObject({ type: "event", event: "page.updated", pageId: openPage });
      expect(await bReplay.q.next()).toMatchObject({ type: "caught_up", epoch: aCaught.epoch });

      a.ws.close();
      bReplay.ws.close();
    } finally {
      await h.close();
    }
  });
});
