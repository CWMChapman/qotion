import { PurgeWorkspacesV1, type WorkspaceId } from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import type { Db } from "../db/client.ts";
import { purgeWorkspaceActivity } from "../db/purge-workspace.ts";
import { runInTx } from "../db/tx.ts";
import type { Env } from "../env.ts";
import { createBlobStore } from "../infra/blob/index.ts";
import type { Jobs } from "../infra/jobs/port.ts";
import { purgeWorkspaceComments } from "../modules/comments/index.ts";
import { purgeWorkspaceContent } from "../modules/content/index.ts";
import { purgeWorkspaceFiles } from "../modules/files/index.ts";
import { purgeWorkspaceNotifications } from "../modules/notifications/index.ts";
import { deleteWorkspaceRow, listWorkspacesDueForPurge } from "../modules/workspaces/index.ts";

export type DeletionInput = {
  app: FastifyInstance;
  env: Env;
  db: Db;
  jobs: Jobs;
  now: () => Date;
};

/** Soft-deleted workspaces are purged 30 days after deletion. */
export const PURGE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
/** One sweep handles at most this many workspaces; the daily cron picks up the rest. */
export const PURGE_BATCH = 20;

/** One module step per transaction, in the FK `restrict` order; each is safe to re-run. */
function createPurgeOne(db: Db, blob: ReturnType<typeof createBlobStore>) {
  return async (workspaceId: WorkspaceId): Promise<void> => {
    await runInTx(db.pool, (tx) => purgeWorkspaceNotifications({ orm: tx.orm }, workspaceId));
    await runInTx(db.pool, (tx) => purgeWorkspaceComments({ orm: tx.orm }, workspaceId));
    await runInTx(db.pool, (tx) => purgeWorkspaceContent({ orm: tx.orm }, workspaceId));
    await runInTx(db.pool, (tx) => purgeWorkspaceFiles({ db: { orm: tx.orm }, blob }, workspaceId));
    await runInTx(db.pool, (tx) => purgeWorkspaceActivity({ orm: tx.orm }, workspaceId));
    await deleteWorkspaceRow(db, workspaceId);
  };
}

/** The daily `purge-workspaces` sweep: hard-deletes workspaces soft-deleted 30+ days ago. */
export function composeDeletion(input: DeletionInput) {
  const { app, env, db, jobs, now } = input;
  const purgeOne = createPurgeOne(db, createBlobStore(env));

  const registerJobs = async (): Promise<void> => {
    await jobs.register({
      name: "purge-workspaces",
      schema: PurgeWorkspacesV1,
      handler: async () => {
        const before = new Date(now().getTime() - PURGE_RETENTION_MS);
        const due = await listWorkspacesDueForPurge(db, { before, limit: PURGE_BATCH });
        for (const workspaceId of due) {
          try {
            await purgeOne(workspaceId);
          } catch (err) {
            // One bad workspace must not stall the sweep; the next run retries it.
            app.log.error({ err, workspaceId }, "purge-workspaces failed for a workspace");
          }
        }
      },
    });
    await jobs.schedule("purge-workspaces", "15 4 * * *", { v: 1 });
  };

  return { registerJobs };
}
