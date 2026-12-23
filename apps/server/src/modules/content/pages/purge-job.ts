import { drizzle } from "drizzle-orm/node-postgres";
import type pg from "pg";
import type { PageId, PurgeTrashPayload, WorkspaceId } from "@tn/core/contracts";
import { scoped } from "../../../db/scoped.ts";
import { runInTx } from "../../../db/tx.ts";
import type { PagesHooks } from "./hooks.ts";
import { getPageLocked, listExpiredGroupRoots, lockTree } from "./repo.ts";
import { purgeGroup } from "./trash.ts";

/** How long a trash group stays restorable. */
export const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const BATCH = 100;

export type PurgeTrashDeps = {
  pool: pg.Pool;
  now: () => Date;
  hooks: Pick<PagesHooks, "emitPagesAccessChanged">;
};

/** Purges one group in its own transaction; a group a restore or an earlier purge already took is skipped. */
async function purgeOne(deps: PurgeTrashDeps, root: { id: PageId; workspaceId: WorkspaceId }, cutoff: Date): Promise<PageId[]> {
  const ids = await runInTx(deps.pool, async (tx) => {
    const s = scoped(tx, root.workspaceId);
    await lockTree(s);
    const page = await getPageLocked(s, root.id);
    const expired = page !== null && page.trashedAt !== null && page.trashedAt < cutoff && page.trashedRootId === page.id;
    return expired ? purgeGroup(s, page, cutoff) : [];
  });
  await deps.hooks.emitPagesAccessChanged(ids);
  return ids;
}

/**
 * Deletes every trash group older than 30 days. Internal work, not a service method: no op, no
 * activity row (the pages left every client's tree when they were trashed). Each group is purged under the
 * workspace tree lock and re-checked there, so a restore that won the race is kept. Returns the ids deleted.
 */
export async function purgeExpiredTrash(deps: PurgeTrashDeps, o: { now: Date }): Promise<PageId[]> {
  const cutoff = new Date(o.now.getTime() - TRASH_RETENTION_MS);
  const orm = drizzle({ client: deps.pool });
  const purged: PageId[] = [];
  for (;;) {
    const roots = await listExpiredGroupRoots(orm, { olderThan: cutoff, limit: BATCH });
    let deleted = 0;
    for (const root of roots) {
      const ids = await purgeOne(deps, root, cutoff);
      deleted += ids.length;
      purged.push(...ids);
    }
    // A full batch of roots that deleted nothing would repeat forever; the next run retries them.
    if (deleted === 0 || roots.length < BATCH) return purged;
  }
}

/** The `purge-trash` job handler (registered and scheduled daily 03:00 by the composition root). */
export function createPurgeTrashHandler(deps: PurgeTrashDeps): (payload: PurgeTrashPayload) => Promise<void> {
  return async () => {
    await purgeExpiredTrash(deps, { now: deps.now() });
  };
}
