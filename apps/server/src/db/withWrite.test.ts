import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { TeamId, UserId, WorkspaceId } from "@tn/core/contracts";
import { FIXED_NOW } from "../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../test/harness/db.ts";
import { AppError } from "../errors.ts";
import { isNoticeMessage, type ActivityBusMessage, type Bus, type BusMessage } from "../infra/bus/port.ts";
import type { Jobs } from "../infra/jobs/port.ts";
import { systemCtx, type ServiceCtx } from "./ctx.ts";
import { nextSeq } from "./counters.ts";
import { withWrite, type ActivityInput, type WriteDeps } from "./withWrite.ts";
import { redactActivityTitles } from "./activity.ts";
import { runInTx, type WriteTx } from "./tx.ts";

// Activity ids are UUID-shaped and deterministic within the file; the random prefix keeps files that share the database apart.
const PREFIX = randomUUID().slice(0, 8);
let idCounter = 0;
const newId = (): string => {
  idCounter += 1;
  return `${PREFIX}-0000-4000-8000-${idCounter.toString(16).padStart(12, "0")}`;
};

function expectActivity(msg: BusMessage | undefined): ActivityBusMessage {
  expect(msg).toBeDefined();
  if (msg === undefined || isNoticeMessage(msg)) {
    throw new Error(`Expected activity bus message, got ${msg?.kind ?? "undefined"}`);
  }
  return msg;
}

type Recorder = {
  deps: WriteDeps;
  published: BusMessage[];
  enqueued: Array<{ tx: WriteTx; name: string }>;
  onPublish: { current: (msg: BusMessage) => void };
};

function recorder(afterActivity: WriteDeps["afterActivity"] = []): Recorder {
  const published: BusMessage[] = [];
  const enqueued: Array<{ tx: WriteTx; name: string }> = [];
  const onPublish: { current: (msg: BusMessage) => void } = { current: () => undefined };
  const bus: Bus = {
    publish: (msg) => {
      published.push(msg);
      onPublish.current(msg);
    },
    subscribe: () => () => undefined,
    close: () => Promise.resolve(),
  };
  const jobs: Jobs = {
    enqueue: (tx, name) => {
      enqueued.push({ tx, name });
      return Promise.resolve();
    },
    register: () => Promise.resolve(),
    schedule: () => Promise.resolve(),
    start: () => Promise.resolve(),
    stop: () => Promise.resolve(),
  };
  return { deps: { pool: getTestDb().pool, jobs, bus, newId, afterActivity }, published, enqueued, onPublish };
}

async function seedWorkspace(): Promise<{ workspaceId: WorkspaceId; userId: UserId }> {
  const userId = UserId.parse(randomUUID());
  const workspaceId = WorkspaceId.parse(randomUUID());
  const pool = getTestDb().pool;
  await pool.query(`INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, 'U', $2, true)`, [
    userId,
    `${userId}@test.local`,
  ]);
  await pool.query(`INSERT INTO workspaces (id, slug, name, kind, created_by) VALUES ($1, $2, 'WS', 'shared', $3)`, [
    workspaceId,
    `ws-${workspaceId}`,
    userId,
  ]);
  return { workspaceId, userId };
}

function userCtx(workspaceId: WorkspaceId, userId: UserId, clientMutationId: string): ServiceCtx {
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

const TEAM = TeamId.parse("00000000-0000-4000-8000-0000000000aa");
const TARGET = "00000000-0000-4000-8000-0000000000bb";

function write(deps: WriteDeps, ctx: ServiceCtx, activity: Partial<ActivityInput> = {}) {
  return withWrite(deps, ctx, {
    intent: { verb: "thing.created", targetType: "thing" },
    run: () =>
      Promise.resolve({
        result: "ran",
        activity: { verb: "thing.created", targetType: "thing", targetId: TARGET, ...activity },
      }),
    replay: (_tx, _s, prior) => Promise.resolve(`replay:${prior.id}`),
  });
}

async function activityRows(workspaceId: WorkspaceId) {
  const res = await getTestDb().pool.query<{
    id: string;
    seq: string;
    actor_id: string;
    actor_kind: string;
    team_id: string | null;
    event: unknown;
  }>(`SELECT id, seq, actor_id, actor_kind, team_id, event FROM activity WHERE workspace_id = $1 ORDER BY seq`, [
    workspaceId,
  ]);
  return res.rows;
}

describe("withWrite", () => {
  afterAll(async () => {
    await closeTestDb();
  });

  it("assigns seq 1 then 2 and persists teamId + event on the row and in the bus message", async () => {
    const { workspaceId, userId } = await seedWorkspace();
    const rec = recorder();
    await write(rec.deps, userCtx(workspaceId, userId, "m1"), { teamId: TEAM, event: { v: 1, event: "thing.created" } });
    await write(rec.deps, userCtx(workspaceId, userId, "m2"));

    const rows = await activityRows(workspaceId);
    expect(rows.map((r) => Number(r.seq))).toEqual([1, 2]);
    expect(rows[0]?.team_id).toBe(TEAM);
    expect(rows[0]?.event).toEqual({ v: 1, event: "thing.created" });
    expect(rows[1]?.team_id).toBeNull();

    expect(rec.published).toHaveLength(2);
    expect(rec.published[0]).toEqual({
      workspaceId,
      teamId: TEAM,
      seq: 1,
      activityId: rows[0]?.id,
      verb: "thing.created",
      targetType: "thing",
      targetId: TARGET,
      actorId: userId,
      actorKind: "user",
      clientMutationId: "m1",
      at: FIXED_NOW.toISOString(),
      event: null,
    });
    const second = expectActivity(rec.published[1]);
    expect(second.teamId).toBeNull();
    expect(second.event).toBeNull();
  });

  it("hands jobs.enqueue the same WriteTx that run received", async () => {
    const { workspaceId, userId } = await seedWorkspace();
    const rec = recorder();
    let seen: WriteTx | undefined;
    await withWrite(rec.deps, userCtx(workspaceId, userId, "m1"), {
      intent: { verb: "thing.created", targetType: "thing" },
      run: async (tx) => {
        seen = tx;
        await rec.deps.jobs.enqueue(tx, "job.a", { v: 1 });
        return { result: 1, activity: { verb: "thing.created", targetType: "thing", targetId: TARGET } };
      },
      replay: () => Promise.resolve(1),
    });
    expect(rec.enqueued).toHaveLength(1);
    expect(seen).toBeDefined();
    expect(rec.enqueued[0]?.tx).toBe(seen);
  });

  it("run throwing leaves no row and publishes nothing", async () => {
    const { workspaceId, userId } = await seedWorkspace();
    const rec = recorder();
    await expect(
      withWrite(rec.deps, userCtx(workspaceId, userId, "m1"), {
        intent: { verb: "thing.created", targetType: "thing" },
        run: () => Promise.reject(new Error("boom")),
        replay: () => Promise.resolve(0),
      }),
    ).rejects.toThrow("boom");
    expect(await activityRows(workspaceId)).toEqual([]);
    expect(rec.published).toEqual([]);
  });

  it("an afterActivity hook throwing rolls back the row, the seq and the publish", async () => {
    const { workspaceId, userId } = await seedWorkspace();
    const rec = recorder([() => Promise.reject(new Error("hook failed"))]);
    await expect(write(rec.deps, userCtx(workspaceId, userId, "m1"))).rejects.toThrow("hook failed");
    expect(await activityRows(workspaceId)).toEqual([]);
    expect(rec.published).toEqual([]);
    const counter = await getTestDb().pool.query(`SELECT seq FROM workspace_counters WHERE workspace_id = $1`, [
      workspaceId,
    ]);
    expect(counter.rows).toEqual([]);
  });

  it("hooks see the inserted row inside the transaction", async () => {
    const { workspaceId, userId } = await seedWorkspace();
    const seenSeqs: number[] = [];
    const rec = recorder([
      (_tx, row) => {
        seenSeqs.push(row.seq);
        return Promise.resolve();
      },
    ]);
    await write(rec.deps, userCtx(workspaceId, userId, "m1"));
    expect(seenSeqs).toEqual([1]);
  });

  it("publishes only after COMMIT (the row is visible to a fresh pool query)", async () => {
    const { workspaceId, userId } = await seedWorkspace();
    const rec = recorder();
    const visible: boolean[] = [];
    const pending: Array<Promise<void>> = [];
    rec.onPublish.current = (msg) => {
      const activity = expectActivity(msg);
      pending.push(
        getTestDb()
          .pool.query(`SELECT 1 FROM activity WHERE id = $1`, [activity.activityId])
          .then((res) => {
            visible.push(res.rowCount === 1);
          }),
      );
    };
    await write(rec.deps, userCtx(workspaceId, userId, "m1"));
    await Promise.all(pending);
    expect(visible).toEqual([true]);
  });

  it("same actor + same id replays: no new row, no publish, replay gets the prior row", async () => {
    const { workspaceId, userId } = await seedWorkspace();
    const rec = recorder();
    const ctx = userCtx(workspaceId, userId, "m1");
    expect(await write(rec.deps, ctx)).toBe("ran");
    const [first] = await activityRows(workspaceId);
    expect(await write(rec.deps, ctx)).toBe(`replay:${first?.id}`);
    expect(await activityRows(workspaceId)).toHaveLength(1);
    expect(rec.published).toHaveLength(1);
  });

  it("same id with a different verb is IDEMPOTENCY_CONFLICT", async () => {
    const { workspaceId, userId } = await seedWorkspace();
    const rec = recorder();
    const ctx = userCtx(workspaceId, userId, "m1");
    await write(rec.deps, ctx);
    const err: unknown = await withWrite(rec.deps, ctx, {
      intent: { verb: "thing.deleted", targetType: "thing" },
      run: () =>
        Promise.resolve({ result: 1, activity: { verb: "thing.deleted", targetType: "thing", targetId: TARGET } }),
      replay: () => Promise.resolve(1),
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    expect(await activityRows(workspaceId)).toHaveLength(1);
  });

  it("another actor reusing the id gets its own row", async () => {
    const a = await seedWorkspace();
    const b = await seedWorkspace();
    const rec = recorder();
    // Same workspace, two actors: make b a second user of a's workspace by using its user id.
    expect(await write(rec.deps, userCtx(a.workspaceId, a.userId, "shared-id"))).toBe("ran");
    expect(await write(rec.deps, userCtx(a.workspaceId, b.userId, "shared-id"))).toBe("ran");
    const rows = await activityRows(a.workspaceId);
    expect(rows.map((r) => r.actor_id).sort()).toEqual([a.userId, b.userId].sort());
    expect(rows.map((r) => Number(r.seq))).toEqual([1, 2]);
  });

  it("two concurrent calls with one id: the loser hits the unique violation, re-enters and replays", async () => {
    const { workspaceId, userId } = await seedWorkspace();
    // Winner: parks inside its transaction (row inserted, uncommitted) until the loser has started.
    let releaseWinner!: () => void;
    const winnerParked = new Promise<void>((resolve) => {
      releaseWinner = resolve;
    });
    let hookCalls = 0;
    const rec = recorder([
      async () => {
        hookCalls += 1;
        if (hookCalls === 1) await winnerParked;
      },
    ]);
    const ctx = userCtx(workspaceId, userId, "m1");
    let runs = 0;
    let replays = 0;
    let winnerInHook!: () => void;
    const winnerReady = new Promise<void>((resolve) => {
      winnerInHook = resolve;
    });
    const call = (isLoser: boolean) =>
      withWrite(rec.deps, ctx, {
        intent: { verb: "thing.created", targetType: "thing" },
        run: async () => {
          runs += 1;
          // The loser's lookup saw nothing (the winner has not committed); let the winner finish now.
          // Its nextSeq then blocks on the counter row until the winner commits, and its insert 23505s.
          if (isLoser) setTimeout(releaseWinner, 50);
          return { result: "ran", activity: { verb: "thing.created", targetType: "thing", targetId: TARGET } };
        },
        replay: async (_tx, _s, prior) => {
          replays += 1;
          return `replay:${prior.id}`;
        },
      });
    const winner = call(false);
    // Start the loser only once the winner is parked after inserting its row.
    const pollHook = (async () => {
      while (hookCalls === 0) await new Promise((resolve) => setTimeout(resolve, 5));
      winnerInHook();
    })();
    await winnerReady;
    const loser = call(true);
    const results = await Promise.all([winner, loser, pollHook]);
    const rows = await activityRows(workspaceId);
    expect(rows).toHaveLength(1);
    expect(results[0]).toBe("ran");
    expect(results[1]).toBe(`replay:${rows[0]?.id}`);
    expect(runs).toBe(2);
    expect(replays).toBe(1);
    expect(rec.published).toHaveLength(1);
  });

  it("an activity that disagrees with the intent rolls back: no row, no publish", async () => {
    const { workspaceId, userId } = await seedWorkspace();
    const rec = recorder();
    await expect(
      withWrite(rec.deps, userCtx(workspaceId, userId, "m1"), {
        intent: { verb: "a", targetType: "thing" },
        run: () => Promise.resolve({ result: 1, activity: { verb: "b", targetType: "thing", targetId: TARGET } }),
        replay: () => Promise.resolve(1),
      }),
    ).rejects.toThrow(/does not match intent/);
    expect(await activityRows(workspaceId)).toEqual([]);
    expect(rec.published).toEqual([]);
  });

  it("a different targetId than the intent names also rolls back", async () => {
    const { workspaceId, userId } = await seedWorkspace();
    const rec = recorder();
    await expect(
      withWrite(rec.deps, userCtx(workspaceId, userId, "m1"), {
        intent: { verb: "thing.created", targetType: "thing", targetId: "other" },
        run: () =>
          Promise.resolve({ result: 1, activity: { verb: "thing.created", targetType: "thing", targetId: TARGET } }),
        replay: () => Promise.resolve(1),
      }),
    ).rejects.toThrow(/does not match intent/);
    expect(await activityRows(workspaceId)).toEqual([]);
  });

  it("stores event + team_id + from_team_id; the bus message carries no event", async () => {
    const { workspaceId, userId } = await seedWorkspace();
    const rec = recorder();
    const from = TeamId.parse("00000000-0000-4000-8000-0000000000cc");
    await write(rec.deps, userCtx(workspaceId, userId, "m1"), {
      teamId: TEAM,
      fromTeamId: from,
      event: { v: 1, event: "page.moved" },
    });
    const res = await getTestDb().pool.query<{ team_id: string; from_team_id: string; event: unknown }>(
      `SELECT team_id, from_team_id, event FROM activity WHERE workspace_id = $1`,
      [workspaceId],
    );
    expect(res.rows).toEqual([{ team_id: TEAM, from_team_id: from, event: { v: 1, event: "page.moved" } }]);
    expect(expectActivity(rec.published[0]).event).toBeNull();
  });

  it("a page.created with a 2,000-char multibyte title publishes a small BusMessage without the title", async () => {
    const { workspaceId, userId } = await seedWorkspace();
    const rec = recorder();
    const title = "\u00e9".repeat(2000);
    await write(rec.deps, userCtx(workspaceId, userId, "m1"), {
      teamId: TEAM,
      event: { v: 1, event: "page.created", pageId: TARGET, title },
    });
    const json = JSON.stringify(rec.published[0]);
    expect(Buffer.byteLength(json, "utf8")).toBeLessThan(8 * 1024);
    expect(json).not.toContain(title.slice(0, 20));
    expect(expectActivity(rec.published[0]).event).toBeNull();
    const [row] = await activityRows(workspaceId);
    expect(row?.event).toMatchObject({ title });
  });

  it("an event with no teamId and no workspaceWide throws INTERNAL and commits nothing", async () => {
    const { workspaceId, userId } = await seedWorkspace();
    const rec = recorder();
    const err: unknown = await write(rec.deps, userCtx(workspaceId, userId, "m1"), {
      event: { v: 1, event: "thing.created" },
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ code: "INTERNAL" });
    expect(await activityRows(workspaceId)).toEqual([]);
    expect(rec.published).toEqual([]);
  });

  it("workspaceWide: true stores team_id null", async () => {
    const { workspaceId, userId } = await seedWorkspace();
    const rec = recorder();
    await write(rec.deps, userCtx(workspaceId, userId, "m1"), {
      workspaceWide: true,
      event: { v: 1, event: "member.added" },
    });
    const [row] = await activityRows(workspaceId);
    expect(row?.team_id).toBeNull();
    expect(row?.event).toEqual({ v: 1, event: "member.added" });
  });

  it("redactActivityTitles strips title and changed.title only", async () => {
    const { workspaceId, userId } = await seedWorkspace();
    const rec = recorder();
    const other = "00000000-0000-4000-8000-0000000000dd";
    await write(rec.deps, userCtx(workspaceId, userId, "m1"), {
      teamId: TEAM,
      event: { v: 1, event: "page.created", pageId: TARGET, title: "Secret", teamId: TEAM },
    });
    await withWrite(rec.deps, userCtx(workspaceId, userId, "m2"), {
      intent: { verb: "thing.updated", targetType: "thing" },
      run: () =>
        Promise.resolve({
          result: 1,
          activity: {
            verb: "thing.updated",
            targetType: "thing",
            targetId: TARGET,
            teamId: TEAM,
            event: { v: 1, event: "page.updated", pageId: TARGET, changed: { title: "Secret", icon: "x" } },
          },
        }),
      replay: () => Promise.resolve(1),
    });
    await withWrite(rec.deps, userCtx(workspaceId, userId, "m3"), {
      intent: { verb: "thing.created", targetType: "thing" },
      run: () =>
        Promise.resolve({
          result: 1,
          activity: {
            verb: "thing.created",
            targetType: "thing",
            targetId: other,
            teamId: TEAM,
            event: { v: 1, event: "page.created", pageId: other, title: "Keep" },
          },
        }),
      replay: () => Promise.resolve(1),
    });
    await runInTx(getTestDb().pool, (tx) => redactActivityTitles(tx, workspaceId, [TARGET]));
    const rows = await activityRows(workspaceId);
    expect(rows[0]?.event).toEqual({ v: 1, event: "page.created", pageId: TARGET, teamId: TEAM });
    expect(rows[1]?.event).toEqual({ v: 1, event: "page.updated", pageId: TARGET, changed: { icon: "x" } });
    expect(rows[2]?.event).toEqual({ v: 1, event: "page.created", pageId: other, title: "Keep" });
  });

  it("system ctx writes actor_kind and actor_id 'system'", async () => {
    const { workspaceId } = await seedWorkspace();
    const rec = recorder();
    const ctx = systemCtx({ workspaceId, requestId: "job-1", now: FIXED_NOW, newId, clientMutationId: "sys-1" });
    await write(rec.deps, ctx);
    const [row] = await activityRows(workspaceId);
    expect(row?.actor_kind).toBe("system");
    expect(row?.actor_id).toBe("system");
    expect(rec.published[0]).toMatchObject({ actorId: "system", actorKind: "system" });
  });

  it("seq is independent per workspace", async () => {
    const a = await seedWorkspace();
    const b = await seedWorkspace();
    const rec = recorder();
    await write(rec.deps, userCtx(a.workspaceId, a.userId, "m1"));
    await write(rec.deps, userCtx(a.workspaceId, a.userId, "m2"));
    await write(rec.deps, userCtx(b.workspaceId, b.userId, "m1"));
    expect((await activityRows(a.workspaceId)).map((r) => Number(r.seq))).toEqual([1, 2]);
    expect((await activityRows(b.workspaceId)).map((r) => Number(r.seq))).toEqual([1]);
  });

  it("nextSeq starts at 1 and counts up inside a transaction", async () => {
    const { workspaceId } = await seedWorkspace();
    const seqs = await runInTx(getTestDb().pool, async (tx) => [
      await nextSeq(tx, workspaceId),
      await nextSeq(tx, workspaceId),
    ]);
    expect(seqs).toEqual([1, 2]);
  });
});
