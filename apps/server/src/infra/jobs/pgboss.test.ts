import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { getTestDb, closeTestDb } from "../../../test/harness/db.ts";
import { runQueuedJobs } from "../../../test/harness/jobs.ts";
import { runInTx } from "../../db/tx.ts";
import { loadEnv } from "../../env.ts";
import { newId } from "../../ids.ts";
import { createPgBossJobs } from "./pgboss.ts";
import type { Jobs } from "./port.ts";

const SamplePayload = z.object({
  v: z.literal(1),
  noteId: z.string(),
});

describe("pgboss jobs", () => {
  let jobs: Jobs;

  beforeAll(async () => {
    const db = getTestDb();
    jobs = createPgBossJobs({
      pool: db.pool,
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

  it("rolls back enqueued job when transaction throws, and commits on success", async () => {
    const db = getTestDb();
    const queue = `tx-test-${newId()}`;
    const received: Array<{ noteId: string; jobId: string }> = [];

    await jobs.register({
      name: queue,
      schema: SamplePayload,
      handler: async (payload, meta) => {
        received.push({ noteId: payload.noteId, jobId: meta.jobId });
      },
    });

    await expect(
      runInTx(db.pool, async (tx) => {
        await jobs.enqueue(tx, queue, { v: 1, noteId: "rolled-back" });
        throw new Error("abort tx");
      }),
    ).rejects.toThrow("abort tx");

    const afterRollback = await db.pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM pgboss.job WHERE name = $1",
      [queue],
    );
    expect(Number(afterRollback.rows[0]?.count)).toBe(0);

    await runInTx(db.pool, async (tx) => {
      await jobs.enqueue(tx, queue, { v: 1, noteId: "committed" });
    });

    const afterCommit = await db.pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM pgboss.job WHERE name = $1",
      [queue],
    );
    expect(Number(afterCommit.rows[0]?.count)).toBe(1);

    const ran = await runQueuedJobs(jobs, [queue]);
    expect(ran).toBe(1);
    expect(received).toHaveLength(1);
    expect(received[0]?.noteId).toBe("committed");
    expect(received[0]?.jobId).toBeTruthy();
  });

  it("fails invalid payload without running handler", async () => {
    const db = getTestDb();
    const queue = `invalid-test-${newId()}`;
    let called = false;

    await jobs.register({
      name: queue,
      schema: SamplePayload,
      retryLimit: 0,
      handler: async () => {
        called = true;
      },
    });

    await runInTx(db.pool, async (tx) => {
      await jobs.enqueue(tx, queue, { v: 1, wrongField: 123 });
    });

    const ran = await runQueuedJobs(jobs, [queue]);
    expect(ran).toBe(0);
    expect(called).toBe(false);

    const row = await db.pool.query<{ state: string }>(
      "SELECT state FROM pgboss.job WHERE name = $1",
      [queue],
    );
    expect(row.rows[0]?.state).toBe("failed");
  });

  it("upserts schedule idempotently", async () => {
    const db = getTestDb();
    const queue = `sched-test-${newId()}`;

    await jobs.register({
      name: queue,
      schema: SamplePayload,
      handler: async () => undefined,
    });

    await jobs.schedule(queue, "0 * * * *", { v: 1, noteId: "s1" });
    await jobs.schedule(queue, "0 * * * *", { v: 1, noteId: "s2" });

    const rows = await db.pool.query<{ name: string }>(
      "SELECT name FROM pgboss.schedule WHERE name = $1",
      [queue],
    );
    expect(rows.rows).toHaveLength(1);
  });

  it("with workers off, a committed job stays queued until runQueuedJobs consumes it", async () => {
    const db = getTestDb();
    const queue = `no-workers-${newId()}`;
    let runs = 0;
    await jobs.register({
      name: queue,
      schema: SamplePayload,
      handler: async () => {
        runs += 1;
      },
    });
    await runInTx(db.pool, async (tx) => {
      await jobs.enqueue(tx, queue, { v: 1, noteId: "n" });
    });
    // Longer than pg-boss's 2 s poll interval: a background worker would have taken it by now.
    await new Promise((resolve) => setTimeout(resolve, 2_600));
    const state = await db.pool.query<{ state: string }>("SELECT state FROM pgboss.job WHERE name = $1", [queue]);
    expect(state.rows.map((r) => r.state)).toEqual(["created"]);
    expect(runs).toBe(0);
    expect(await runQueuedJobs(jobs, [queue])).toBe(1);
    expect(runs).toBe(1);
  }, 10_000);

  it("with workers on, a job registered before start() is consumed in the background", async () => {
    const db = getTestDb();
    const schema = `pgboss_w_${newId().replaceAll("-", "")}`;
    const live = createPgBossJobs({ pool: db.pool, connectionString: loadEnv().databaseUrl, schema });
    const queue = `bg-${newId()}`;
    const done = new Promise<void>((resolve) => {
      void live.register({ name: queue, schema: SamplePayload, handler: async () => resolve() });
    });
    try {
      await live.start();
      await runInTx(db.pool, async (tx) => {
        await live.enqueue(tx, queue, { v: 1, noteId: "bg" });
      });
      await expect(
        Promise.race([done, new Promise((_, reject) => setTimeout(() => reject(new Error("not consumed")), 8_000))]),
      ).resolves.toBeUndefined();
    } finally {
      await live.stop();
      await db.pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    }
  }, 15_000);

  async function withLiveJobs(run: (live: Jobs, count: (state: string) => Promise<number>) => Promise<void>) {
    const db = getTestDb();
    const schema = `pgboss_t_${newId().replaceAll("-", "")}`;
    const live = createPgBossJobs({ pool: db.pool, connectionString: loadEnv().databaseUrl, schema });
    const count = async (state: string) => {
      const res = await db.pool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM "${schema}".job WHERE state = $1`,
        [state],
      );
      return Number(res.rows[0]?.count);
    };
    try {
      await live.start();
      await run(live, count);
    } finally {
      await live.stop();
      await db.pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    }
  }

  async function enqueueMany(live: Jobs, queue: string, noteIds: readonly string[]) {
    await runInTx(getTestDb().pool, async (tx) => {
      for (const noteId of noteIds) await live.enqueue(tx, queue, { v: 1, noteId });
    });
  }

  it("drains a backlog of 200 on a burst queue quickly, failing only the job that throws", async () => {
    await withLiveJobs(async (live, count) => {
      const queue = `burst-${newId()}`;
      const done = new Set<string>();
      let inFlight = 0;
      let peak = 0;
      await live.register({
        name: queue,
        schema: SamplePayload,
        retryLimit: 0,
        concurrency: 4,
        burst: true,
        handler: async ({ noteId }) => {
          peak = Math.max(peak, (inFlight += 1));
          await new Promise((resolve) => setTimeout(resolve, 20));
          inFlight -= 1;
          if (noteId === "7") throw new Error("boom");
          done.add(noteId);
        },
      });
      await enqueueMany(live, queue, Array.from({ length: 200 }, (_, i) => String(i)));
      await expect.poll(() => count("completed"), { timeout: 10_000, interval: 200 }).toBe(199);
      expect(await count("failed")).toBe(1);
      expect(done.size).toBe(199);
      expect(peak).toBeGreaterThan(1);
    });
  }, 20_000);

  it("takes one job per poll on a queue without burst", async () => {
    await withLiveJobs(async (live) => {
      const queue = `plain-${newId()}`;
      let runs = 0;
      await live.register({ name: queue, schema: SamplePayload, handler: async () => void (runs += 1) });
      await enqueueMany(live, queue, ["a", "b", "c", "d", "e"]);
      await expect.poll(() => runs, { timeout: 8_000, interval: 50 }).toBeGreaterThan(0);
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(runs).toBe(1);
    });
  }, 15_000);

  it("refuses to start if pgboss schema version is newer than code knows", async () => {
    const db = getTestDb();
    // A throwaway schema, so bumping its version cannot disturb tests sharing the "pgboss" schema.
    const schema = `pgboss_newer_${newId().replaceAll("-", "")}`;
    const connectionString = loadEnv().databaseUrl;
    try {
      const first = createPgBossJobs({ pool: db.pool, connectionString, schema, workers: false });
      await first.start();
      await first.stop();
      const current = await db.pool.query<{ version: number }>(`SELECT version FROM "${schema}".version LIMIT 1`);
      const originalVersion = current.rows[0]?.version;
      expect(originalVersion).toBeTypeOf("number");

      await db.pool.query(`UPDATE "${schema}".version SET version = $1`, [(originalVersion ?? 0) + 1]);
      const probe = createPgBossJobs({ pool: db.pool, connectionString, schema, workers: false });
      await expect(probe.start()).rejects.toThrow("PGBOSS_SCHEMA_NEWER");
    } finally {
      await db.pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    }
  }, 20_000);
});
