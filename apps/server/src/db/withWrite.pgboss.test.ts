import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { TeamId, UserId, WorkspaceId } from "@tn/core/contracts";
import { FIXED_NOW } from "../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../test/harness/db.ts";
import { runQueuedJobs } from "../../test/harness/jobs.ts";
import { loadEnv } from "../env.ts";
import { createInProcessBus } from "../infra/bus/inprocess.ts";
import { isNoticeMessage, type BusMessage } from "../infra/bus/port.ts";
import { createPgBossJobs } from "../infra/jobs/pgboss.ts";
import type { Jobs } from "../infra/jobs/port.ts";
import type { ServiceCtx } from "./ctx.ts";
import { withWrite, type WriteDeps } from "./withWrite.ts";

// Activity ids are UUID-shaped and deterministic within the file; the random prefix keeps files that share the database apart.
const PREFIX = randomUUID().slice(0, 8);
let idCounter = 0;
const newId = (): string => {
  idCounter += 1;
  return `${PREFIX}-0000-4000-8000-${idCounter.toString(16).padStart(12, "0")}`;
};

const SamplePayload = z.object({
  v: z.literal(1),
  noteId: z.string(),
});

const TEAM = TeamId.parse("00000000-0000-4000-8000-0000000000cc");
const TARGET = "00000000-0000-4000-8000-0000000000dd";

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

async function countJobs(queue: string): Promise<number> {
  const res = await getTestDb().pool.query<{ count: string }>(
    "SELECT count(*)::text AS count FROM pgboss.job WHERE name = $1",
    [queue],
  );
  return Number(res.rows[0]?.count);
}

async function countActivity(workspaceId: WorkspaceId): Promise<number> {
  const res = await getTestDb().pool.query<{ count: string }>(
    "SELECT count(*)::text AS count FROM activity WHERE workspace_id = $1",
    [workspaceId],
  );
  return Number(res.rows[0]?.count);
}

describe("withWrite + pg-boss", () => {
  let jobs: Jobs;

  beforeAll(async () => {
    jobs = createPgBossJobs({
      pool: getTestDb().pool,
      connectionString: loadEnv().databaseUrl,
      schema: "pgboss",
      workers: false,
    });
    await jobs.start();
  });

  afterAll(async () => {
    await jobs.stop();
    await closeTestDb();
  });

  it("a run that enqueues a job and then throws leaves no job, no activity row and publishes nothing", async () => {
    const { workspaceId, userId } = await seedWorkspace();
    const queue = `wwpg-rollback-${newId()}`;
    const received: string[] = [];
    await jobs.register({
      name: queue,
      schema: SamplePayload,
      handler: async (payload) => {
        received.push(payload.noteId);
      },
    });
    const pool = getTestDb().pool;
    const bus = createInProcessBus({ logger: { error: () => undefined } });
    const published: BusMessage[] = [];
    bus.subscribe(workspaceId, (msg) => published.push(msg));
    const d: WriteDeps = { pool, jobs, bus, newId, afterActivity: [] };

    await expect(
      withWrite(d, userCtx(workspaceId, userId, "rollback-1"), {
        intent: { verb: "thing.created", targetType: "thing" },
        run: async (tx) => {
          await jobs.enqueue(tx, queue, { v: 1, noteId: "rolled-back" });
          throw new Error("abort run");
        },
        replay: () => Promise.resolve("unused"),
      }),
    ).rejects.toThrow("abort run");

    expect(await countJobs(queue)).toBe(0);
    expect(await countActivity(workspaceId)).toBe(0);
    expect(published).toHaveLength(0);
    expect(await runQueuedJobs(jobs, [queue])).toBe(0);
    expect(received).toHaveLength(0);
  });

  it("a successful write commits the job and the activity row; the job runs once; the subscriber hears it after commit", async () => {
    const { workspaceId, userId } = await seedWorkspace();
    const queue = `wwpg-commit-${newId()}`;
    const received: Array<{ noteId: string; jobId: string }> = [];
    await jobs.register({
      name: queue,
      schema: SamplePayload,
      handler: async (payload, meta) => {
        received.push({ noteId: payload.noteId, jobId: meta.jobId });
      },
    });

    const pool = getTestDb().pool;
    const bus = createInProcessBus({ logger: { error: () => undefined } });
    // Publish runs after COMMIT: a fresh pool connection must already see the activity row.
    const heard = new Promise<{ msg: BusMessage; committed: boolean }>((resolve, reject) => {
      bus.subscribe(workspaceId, (msg) => {
        if (isNoticeMessage(msg)) {
          reject(new Error(`Expected activity bus message, got ${msg.kind}`));
          return;
        }
        pool
          .query<{ count: string }>("SELECT count(*)::text AS count FROM activity WHERE id = $1", [msg.activityId])
          .then((res) => resolve({ msg, committed: Number(res.rows[0]?.count) === 1 }), reject);
      });
    });

    const d: WriteDeps = { pool, jobs, bus, newId, afterActivity: [] };
    const result = await withWrite(d, userCtx(workspaceId, userId, "commit-1"), {
      intent: { verb: "thing.created", targetType: "thing" },
      run: async (tx) => {
        await jobs.enqueue(tx, queue, { v: 1, noteId: "committed" });
        return {
          result: "ran",
          activity: { verb: "thing.created", targetType: "thing", targetId: TARGET, teamId: TEAM },
        };
      },
      replay: () => Promise.resolve("replayed"),
    });
    expect(result).toBe("ran");

    expect(await countJobs(queue)).toBe(1);
    expect(await countActivity(workspaceId)).toBe(1);

    expect(await runQueuedJobs(jobs, [queue])).toBe(1);
    expect(received).toHaveLength(1);
    expect(received[0]?.noteId).toBe("committed");
    expect(received[0]?.jobId).toBeTruthy();
    expect(await runQueuedJobs(jobs, [queue])).toBe(0);

    const { msg, committed } = await heard;
    expect(msg).toMatchObject({ workspaceId, seq: 1, teamId: TEAM, actorId: userId });
    expect(committed).toBe(true);
  });
});
