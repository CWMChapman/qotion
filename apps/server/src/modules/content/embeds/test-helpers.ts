import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { CollectionId, PageId, ViewId, WorkspaceId } from "@tn/core/contracts";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { seedPage } from "../../../../test/harness/content.ts";
import { runQueuedJobs } from "../../../../test/harness/jobs.ts";
import type { Db } from "../../../db/client.ts";
import { runInTx } from "../../../db/tx.ts";
import { loadEnv } from "../../../env.ts";
import { newId } from "../../../ids.ts";
import { createPgBossJobs } from "../../../infra/jobs/pgboss.ts";
import type { JobPayload, Jobs, JobSpec } from "../../../infra/jobs/port.ts";
import { blocks } from "../docs/tables.ts";
import { createTestPages } from "../pages/test-helpers.ts";
import { collections, pageEmbeds, views } from "../schema/tables.ts";
import {
  deriveEmbedsJob,
  embedsOnBodyDerived,
  embedsOnPagesAccessChanged,
  sweepOrphanInlineJob,
} from "./public.ts";

function createInProcessJobs(): { jobs: Jobs; drain: (names: readonly string[]) => Promise<number> } {
  const runners = new Map<string, (raw: unknown, meta: { jobId: string }) => Promise<void>>();
  const queue: Array<{ name: string; payload: JobPayload }> = [];
  const jobs: Jobs = {
    async enqueue(_tx, name, payload) {
      queue.push({ name, payload });
    },
    async register<P extends JobPayload>(spec: JobSpec<P>) {
      runners.set(spec.name, async (raw, meta) => spec.handler(spec.schema.parse(raw), meta));
    },
    async schedule() {},
    async start() {},
    async stop() {},
  };
  const drain = async (names: readonly string[]) => {
    let ran = 0;
    for (;;) {
      const idx = queue.findIndex((j) => names.includes(j.name));
      if (idx === -1) break;
      const [item] = queue.splice(idx, 1);
      if (!item) continue;
      const run = runners.get(item.name);
      if (!run) throw new Error(`Missing job spec: ${item.name}`);
      await run(item.payload, { jobId: randomUUID() });
      ran += 1;
    }
    return ran;
  };
  return { jobs, drain };
}

function createEmbedQueries(db: Db) {
  return {
    async getEmbeds(workspaceId: WorkspaceId, pageId: PageId) {
      return db.orm
        .select()
        .from(pageEmbeds)
        .where(and(eq(pageEmbeds.workspaceId, workspaceId), eq(pageEmbeds.pageId, pageId)));
    },
    async getCollectionRow(workspaceId: WorkspaceId, collectionId: CollectionId) {
      const [row] = await db.orm
        .select()
        .from(collections)
        .where(and(eq(collections.workspaceId, workspaceId), eq(collections.id, collectionId)));
      return row ?? null;
    },
    async getViewRow(workspaceId: WorkspaceId, viewId: ViewId) {
      const [row] = await db.orm
        .select()
        .from(views)
        .where(and(eq(views.workspaceId, workspaceId), eq(views.id, viewId)));
      return row ?? null;
    },
  };
}

export function createEmbedsTestEnv(
  db: Db,
  opts: { now?: () => Date; graceSeconds?: number; usePgBoss?: boolean } = {},
) {
  const now = opts.now ?? (() => FIXED_NOW);
  const pagesEnv = createTestPages(db);
  const inProc = (opts.usePgBoss ?? true) ? null : createInProcessJobs();
  const jobs: Jobs =
    inProc?.jobs ??
    createPgBossJobs({ pool: db.pool, connectionString: loadEnv().databaseUrl, schema: "pgboss", workers: false });

  const onBodyDerived = embedsOnBodyDerived({ jobs });
  pagesEnv.hooks.onPagesAccessChanged(embedsOnPagesAccessChanged({ pool: db.pool }));

  return {
    ...pagesEnv,
    ...createEmbedQueries(db),
    jobs,
    onBodyDerived,
    seedHostPage: seedPage,
    async start() {
      await jobs.register(
        deriveEmbedsJob({ pool: db.pool, jobs, pages: pagesEnv.service, now, newId, graceSeconds: opts.graceSeconds ?? 0, trashDelaySeconds: 0 }),
      );
      await jobs.register(
        sweepOrphanInlineJob({ pool: db.pool, write: pagesEnv.write, pages: pagesEnv.service, now, newId }),
      );
      await jobs.start();
    },
    async stop() {
      await jobs.stop();
    },
    async setBlocksAndDerive(
      workspaceId: WorkspaceId,
      pageId: PageId,
      pointers: Array<{ collectionId: CollectionId; viewId: ViewId }>,
    ) {
      await runInTx(db.pool, async (tx) => {
        await tx.orm.delete(blocks).where(and(eq(blocks.workspaceId, workspaceId), eq(blocks.pageId, pageId)));
        for (let i = 0; i < pointers.length; i++) {
          const p = pointers[i];
          if (!p) continue;
          await tx.orm.insert(blocks).values({
            workspaceId, pageId, id: randomUUID(), parentBlockId: null, type: "databaseView",
            props: { databaseId: p.collectionId, viewId: p.viewId }, content: [], ord: i,
          });
        }
        await onBodyDerived(tx, { workspaceId, pageId });
      });
      await (inProc ? inProc.drain(["derive-embeds"]) : runQueuedJobs(jobs, ["derive-embeds"]));
    },
    async runSweeps() {
      return inProc ? inProc.drain(["sweep-orphan-inline"]) : runQueuedJobs(jobs, ["sweep-orphan-inline"]);
    },
  };
}
