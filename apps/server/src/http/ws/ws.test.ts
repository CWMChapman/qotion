import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import {
  PageId,
  PROTOCOL,
  TeamId,
  UserId,
  WorkspaceId,
  storedPageCreated,
  storedPageMoved,
  storedPageUpdated,
} from "@tn/core/contracts";
import { buildTestApp } from "../../../test/harness/app.ts";
import { FIXED_NOW } from "../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import { createFakeAuth } from "../../../test/harness/fake-auth.ts";
import { startTestServer } from "../../../test/harness/server.ts";
import { installEpoch } from "../../db/activity-replay.ts";
import { nextSeq } from "../../db/counters.ts";
import type { ServiceCtx } from "../../db/ctx.ts";
import { runInTx } from "../../db/tx.ts";
import { withWrite, type WriteDeps } from "../../db/withWrite.ts";
import { createInProcessBus } from "../../infra/bus/inprocess.ts";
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

async function createTestHarness(opts: { maxSocketsPerUser?: number } = {}) {
  const db = getTestDb();
  const auth = createFakeAuth();
  const bus = createInProcessBus();
  const access = createWorkspaceAccess({ orm: db.orm });
  let nowMs = FIXED_NOW.getTime();
  const hub = createWsHub({
    db,
    auth,
    bus,
    access,
    env: { realtimeMaxSocketsPerUser: opts.maxSocketsPerUser ?? 20 },
    now: () => new Date(nowMs),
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
    advanceMs: (ms: number) => {
      nowMs += ms;
    },
    close: async () => {
      await server.close();
      await bus.close();
    },
  };
}

function connectWs(
  wsUrl: string,
  opts: { account?: number | string; user?: string; cookie?: string; origin?: string },
): WebSocket {
  const qs = new URLSearchParams();
  if (opts.account !== undefined) qs.set("account", String(opts.account));
  if (opts.user !== undefined) qs.set("user", opts.user);
  const headers: Record<string, string> = {};
  if (opts.cookie !== undefined) headers["cookie"] = `tn-fake=${opts.cookie}`;
  if (opts.origin !== undefined) headers["origin"] = opts.origin;
  return new WebSocket(`${wsUrl}/ws?${qs.toString()}`, { headers });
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

function waitForClose(ws: WebSocket): Promise<{ code: number; reason: string }> {
  return new Promise((resolve) => {
    ws.once("close", (code, reason) => resolve({ code, reason: reason.toString() }));
  });
}

function waitForUnexpectedResponse(ws: WebSocket): Promise<number> {
  return new Promise((resolve, reject) => {
    ws.once("unexpected-response", (_req, res) => resolve(res.statusCode ?? 0));
    ws.once("open", () => reject(new Error("expected upgrade refusal, but socket opened")));
  });
}

describe("/ws hub integration", () => {
  afterAll(async () => {
    await closeTestDb();
  });

  it("upgrade guards, hello since=null, live withWrite prev chaining, and reconnect replay", async () => {
    const h = await createTestHarness();
    try {
      const { userA, workspaceId, openTeam } = await seedWorld();
      h.auth.addDevice("dev-a", [{ id: userA, email: `${userA}@test.local`, name: "Alice", image: null }]);

      const foreign = connectWs(h.server.wsUrl, {
        account: 0,
        user: userA,
        cookie: "dev-a",
        origin: "https://evil.example",
      });
      expect(await waitForUnexpectedResponse(foreign)).toBe(403);

      const badQuery = connectWs(h.server.wsUrl, {
        account: "not-a-number",
        user: userA,
        cookie: "dev-a",
        origin: h.server.origin,
      });
      expect(await waitForUnexpectedResponse(badQuery)).toBe(400);

      const ws = connectWs(h.server.wsUrl, { account: 0, user: userA, cookie: "dev-a", origin: h.server.origin });
      const q = createMsgQueue(ws);
      await waitForOpen(ws);

      ws.send(JSON.stringify({ type: "hello", protocol: PROTOCOL, workspaceId, since: null, epoch: null }));
      const caughtUp = (await q.next()) as { type: string; seq: number; epoch: string };
      expect(caughtUp.type).toBe("caught_up");
      expect(caughtUp.seq).toBe(0);

      const pageId = PageId.parse(randomUUID());
      await withWrite(h.writeDeps, makeCtx(workspaceId, userA, "mut-1"), {
        intent: { verb: "page.created", targetType: "page", targetId: pageId },
        run: async () => ({
          result: pageId,
          activity: {
            verb: "page.created",
            targetType: "page",
            targetId: pageId,
            teamId: openTeam,
            event: storedPageCreated(openTeam, {
              pageId,
              parentType: "team",
              parentPageId: null,
              title: "One",
              position: "a0",
              version: 1,
            }),
          },
        }),
        replay: async () => pageId,
      });

      const ev1 = (await q.next()) as { type: string; seq: number; prev: number; event: string; clientMutationId?: string };
      expect(ev1).toMatchObject({ type: "event", seq: 1, prev: 0, event: "page.created", clientMutationId: "mut-1" });

      ws.close();

      await withWrite(h.writeDeps, makeCtx(workspaceId, userA, "mut-2"), {
        intent: { verb: "page.updated", targetType: "page", targetId: pageId },
        run: async () => ({
          result: pageId,
          activity: {
            verb: "page.updated",
            targetType: "page",
            targetId: pageId,
            teamId: openTeam,
            event: storedPageUpdated(openTeam, { pageId, version: 2, changed: { title: "Two" } }),
          },
        }),
        replay: async () => pageId,
      });

      const ws2 = connectWs(h.server.wsUrl, { account: 0, user: userA, cookie: "dev-a", origin: h.server.origin });
      const q2 = createMsgQueue(ws2);
      await waitForOpen(ws2);
      ws2.send(JSON.stringify({ type: "hello", protocol: PROTOCOL, workspaceId, since: 1, epoch: caughtUp.epoch }));

      const ev2 = (await q2.next()) as { type: string; seq: number; prev: number; event: string };
      expect(ev2).toMatchObject({ type: "event", seq: 2, prev: 1, event: "page.updated" });
      const caughtUp2 = (await q2.next()) as { type: string; seq: number };
      expect(caughtUp2).toMatchObject({ type: "caught_up", seq: 2 });
      ws2.close();
    } finally {
      await h.close();
    }
  });

  it("replay cap 10001 -> reset{too_far}, wrong epoch -> reset{epoch}, protocol 0 -> upgrade_required, 3 hellos -> 4429", async () => {
    const h = await createTestHarness();
    try {
      const { userA, workspaceId, openTeam } = await seedWorld();
      h.auth.addDevice("dev-a", [{ id: userA, email: `${userA}@test.local`, name: "Alice", image: null }]);
      const pageId = PageId.parse(randomUUID());

      // Seed 10,001 rows in one bulk SQL insert
      await runInTx(h.db.pool, async (tx) => {
        const ev = JSON.stringify(storedPageUpdated(openTeam, { pageId, version: 1, changed: { title: "B" } }));
        await tx.client.query(
          `INSERT INTO activity (id, seq, workspace_id, team_id, actor_id, actor_kind, client_mutation_id, verb, target_type, target_id, event, request_id, at)
           SELECT gen_random_uuid()::text, g, $1, $2, $3, 'user', 'm-' || g, 'page.updated', 'page', $4, $5::jsonb, 'r1', $6
           FROM generate_series(1, 10001) AS g`,
          [workspaceId, openTeam, userA, pageId, ev, FIXED_NOW],
        );
        await tx.client.query(
          `INSERT INTO workspace_counters (workspace_id, seq) VALUES ($1, 10001)
           ON CONFLICT (workspace_id) DO UPDATE SET seq = 10001`,
          [workspaceId],
        );
      });

      const ws1 = connectWs(h.server.wsUrl, { account: 0, user: userA, cookie: "dev-a", origin: h.server.origin });
      const q1 = createMsgQueue(ws1);
      await waitForOpen(ws1);
      ws1.send(JSON.stringify({ type: "hello", protocol: PROTOCOL, workspaceId, since: 0, epoch: null }));
      expect(await q1.next()).toEqual({ type: "reset", reason: "too_far" });

      h.advanceMs(2_500);
      ws1.send(JSON.stringify({ type: "hello", protocol: PROTOCOL, workspaceId, since: 0, epoch: "wrong-epoch" }));
      expect(await q1.next()).toEqual({ type: "reset", reason: "epoch" });
      ws1.close();

      const wsProto = connectWs(h.server.wsUrl, { account: 0, user: userA, cookie: "dev-a", origin: h.server.origin });
      const qProto = createMsgQueue(wsProto);
      await waitForOpen(wsProto);
      const closeProtoP = waitForClose(wsProto);
      wsProto.send(JSON.stringify({ type: "hello", protocol: 0, workspaceId, since: null, epoch: null }));
      expect(await qProto.next()).toEqual({ type: "upgrade_required", minProtocol: PROTOCOL });
      expect((await closeProtoP).code).toBe(4426);

      const wsFlood = connectWs(h.server.wsUrl, { account: 0, user: userA, cookie: "dev-a", origin: h.server.origin });
      await waitForOpen(wsFlood);
      const closeFloodP = waitForClose(wsFlood);
      for (let i = 0; i < 3; i++) {
        wsFlood.send(JSON.stringify({ type: "hello", protocol: PROTOCOL, workspaceId, since: null, epoch: null }));
      }
      expect((await closeFloodP).code).toBe(4429);
    } finally {
      await h.close();
    }
  });

  it("private team isolation, null teamId, forged bus message, prev continuity across filtered rows, page.left vs page.moved, clientMutationId, unparseable", async () => {
    const h = await createTestHarness();
    try {
      const { userA, userB, workspaceId, openTeam, privTeam } = await seedWorld();
      h.auth.addDevice("dev-a", [{ id: userA, email: `${userA}@test.local`, name: "Alice", image: null }]);
      h.auth.addDevice("dev-b", [{ id: userB, email: `${userB}@test.local`, name: "Bob", image: null }]);

      const wsA = connectWs(h.server.wsUrl, { account: 0, user: userA, cookie: "dev-a", origin: h.server.origin });
      const wsB = connectWs(h.server.wsUrl, { account: 0, user: userB, cookie: "dev-b", origin: h.server.origin });
      const qA = createMsgQueue(wsA);
      const qB = createMsgQueue(wsB);
      await Promise.all([waitForOpen(wsA), waitForOpen(wsB)]);

      wsA.send(JSON.stringify({ type: "hello", protocol: PROTOCOL, workspaceId, since: null, epoch: null }));
      wsB.send(JSON.stringify({ type: "hello", protocol: PROTOCOL, workspaceId, since: null, epoch: null }));
      await qA.next();
      await qB.next();

      const pageId = PageId.parse(randomUUID());

      // 1. Open team event written by userA -> B receives without clientMutationId
      await withWrite(h.writeDeps, makeCtx(workspaceId, userA, "mut-open-1"), {
        intent: { verb: "page.created", targetType: "page", targetId: pageId },
        run: async () => ({
          result: pageId,
          activity: {
            verb: "page.created",
            targetType: "page",
            targetId: pageId,
            teamId: openTeam,
            event: storedPageCreated(openTeam, {
              pageId,
              parentType: "team",
              parentPageId: null,
              title: "Open",
              position: "a0",
              version: 1,
            }),
          },
        }),
        replay: async () => pageId,
      });

      const a1 = (await qA.next()) as { seq: number; clientMutationId?: string };
      const b1 = (await qB.next()) as { seq: number; clientMutationId?: string };
      expect(a1.seq).toBe(1);
      expect(a1.clientMutationId).toBe("mut-open-1");
      expect(b1.seq).toBe(1);
      expect(b1.clientMutationId).toBeUndefined();

      // 2. Private team event -> A receives seq 2, B does NOT
      await withWrite(h.writeDeps, makeCtx(workspaceId, userA, "mut-priv"), {
        intent: { verb: "page.created", targetType: "page", targetId: pageId },
        run: async () => ({
          result: pageId,
          activity: {
            verb: "page.created",
            targetType: "page",
            targetId: pageId,
            teamId: privTeam,
            event: storedPageCreated(privTeam, {
              pageId,
              parentType: "team",
              parentPageId: null,
              title: "Secret",
              position: "a0",
              version: 1,
            }),
          },
        }),
        replay: async () => pageId,
      });
      expect(((await qA.next()) as { seq: number }).seq).toBe(2);

      // 3. Hand-seeded null team_id row + forged BusMessage -> neither delivers
      const s3 = await runInTx(h.db.pool, async (tx) => {
        const seq = await nextSeq(tx, workspaceId);
        await tx.client.query(
          `INSERT INTO activity (id, seq, workspace_id, team_id, actor_id, actor_kind, client_mutation_id, verb, target_type, target_id, event, request_id, at)
           VALUES ($1, $2, $3, NULL, $4, 'user', $5, 'page.updated', 'page', $6, $7::jsonb, 'r1', $8)`,
          [
            randomUUID(),
            seq,
            workspaceId,
            userA,
            randomUUID(),
            pageId,
            JSON.stringify({ v: 1, event: "page.updated", teamId: null, pageId, version: 2, changed: { title: "Null" } }),
            FIXED_NOW,
          ],
        );
        return seq;
      });
      h.bus.publish({
        workspaceId,
        teamId: null,
        seq: s3,
        activityId: randomUUID(),
        verb: "page.updated",
        targetType: "page",
        targetId: pageId,
        actorId: userA,
        actorKind: "user",
        clientMutationId: "forged",
        at: FIXED_NOW.toISOString(),
        event: { v: 1, event: "page.updated", teamId: openTeam, pageId, version: 9, changed: { title: "Forged" } },
      });

      // 4. Unparseable stored event -> skipped
      const s4 = await runInTx(h.db.pool, async (tx) => {
        const seq = await nextSeq(tx, workspaceId);
        await tx.client.query(
          `INSERT INTO activity (id, seq, workspace_id, team_id, actor_id, actor_kind, client_mutation_id, verb, target_type, target_id, event, request_id, at)
           VALUES ($1, $2, $3, $4, $5, 'user', $6, 'page.updated', 'page', $7, $8::jsonb, 'r1', $9)`,
          [randomUUID(), seq, workspaceId, openTeam, userA, randomUUID(), pageId, JSON.stringify({ v: 99, event: "bad" }), FIXED_NOW],
        );
        return seq;
      });
      h.bus.publish({
        workspaceId,
        teamId: openTeam,
        seq: s4,
        activityId: randomUUID(),
        verb: "page.updated",
        targetType: "page",
        targetId: pageId,
        actorId: userA,
        actorKind: "user",
        clientMutationId: "bad",
        at: FIXED_NOW.toISOString(),
        event: null,
      });

      // 5. Move from openTeam -> privTeam: B gets page.left with prev=1 (no gap!), A gets page.moved with prev=2
      await withWrite(h.writeDeps, makeCtx(workspaceId, userA, "mut-move"), {
        intent: { verb: "page.moved", targetType: "page", targetId: pageId },
        run: async () => ({
          result: pageId,
          activity: {
            verb: "page.moved",
            targetType: "page",
            targetId: pageId,
            teamId: privTeam,
            fromTeamId: openTeam,
            event: storedPageMoved(privTeam, {
              pageId,
              fromTeamId: openTeam,
              parentType: "team",
              parentPageId: null,
              position: "a0",
              version: 3,
              movedIds: [pageId],
            }),
          },
        }),
        replay: async () => pageId,
      });

      const aMove = (await qA.next()) as { seq: number; prev: number; event: string };
      const bLeft = (await qB.next()) as { seq: number; prev: number; event: string; teamId: string; title?: string };
      expect(aMove).toMatchObject({ seq: 5, prev: 2, event: "page.moved" });
      expect(bLeft).toMatchObject({ seq: 5, prev: 1, event: "page.left", teamId: openTeam });
      expect(bLeft.title).toBeUndefined();

      // Also verify replay skips unparseable & private & null-team for B
      const epoch = await installEpoch(h.db);
      const wsB2 = connectWs(h.server.wsUrl, { account: 0, user: userB, cookie: "dev-b", origin: h.server.origin });
      const qB2 = createMsgQueue(wsB2);
      await waitForOpen(wsB2);
      wsB2.send(JSON.stringify({ type: "hello", protocol: PROTOCOL, workspaceId, since: 0, epoch }));
      expect(await qB2.next()).toMatchObject({ seq: 1, prev: 0, event: "page.created" });
      expect(await qB2.next()).toMatchObject({ seq: 5, prev: 1, event: "page.left" });
      expect(await qB2.next()).toMatchObject({ type: "caught_up", seq: 5 });

      wsA.close();
      wsB.close();
      wsB2.close();
    } finally {
      await h.close();
    }
  });

  it("closeUserConnections after removing membership -> 4403, 21st socket refused, expired session closed on tick", async () => {
    const h = await createTestHarness({ maxSocketsPerUser: 20 });
    try {
      const { userA, userB, workspaceId } = await seedWorld();
      h.auth.addDevice("dev-a", [{ id: userA, email: `${userA}@test.local`, name: "Alice", image: null }]);
      h.auth.addDevice("dev-b", [{ id: userB, email: `${userB}@test.local`, name: "Bob", image: null }]);

      // 1. closeUserConnections after removing membership -> reset{access_changed} + 4403
      const wsB = connectWs(h.server.wsUrl, { account: 0, user: userB, cookie: "dev-b", origin: h.server.origin });
      const qB = createMsgQueue(wsB);
      await waitForOpen(wsB);
      wsB.send(JSON.stringify({ type: "hello", protocol: PROTOCOL, workspaceId, since: null, epoch: null }));
      await qB.next();

      await h.db.pool.query(`DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`, [workspaceId, userB]);
      const closeBP = waitForClose(wsB);
      await h.hub.closeUserConnections(userB, workspaceId);
      expect(await qB.next()).toEqual({ type: "reset", reason: "access_changed" });
      expect((await closeBP).code).toBe(4403);

      // 2. 21st socket refused
      const sockets: WebSocket[] = [];
      for (let i = 0; i < 20; i++) {
        const s = connectWs(h.server.wsUrl, { account: 0, user: userA, cookie: "dev-a", origin: h.server.origin });
        await waitForOpen(s);
        sockets.push(s);
      }
      const s21 = connectWs(h.server.wsUrl, { account: 0, user: userA, cookie: "dev-a", origin: h.server.origin });
      expect(await waitForUnexpectedResponse(s21)).toBe(429);

      // 3. Expired session closed on revalidate tick
      const accounts = await h.auth.listAccounts(new Headers({ cookie: "tn-fake=dev-a" }));
      const sessionId = accounts[0]!.sessionId;
      h.auth.expire(sessionId);
      const close0 = waitForClose(sockets[0]!);
      await h.hub.runRevalidateTick();
      expect((await close0).code).toBe(4401);

      for (const s of sockets.slice(1)) s.close();
    } finally {
      await h.close();
    }
  });
});
