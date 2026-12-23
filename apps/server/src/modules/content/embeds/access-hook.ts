import type pg from "pg";
import { runInTx } from "../../../db/tx.ts";
import type { PagesAccessChangedHandler } from "../pages/public.ts";
import { clearOrphanedForRestoredCollections } from "./repo.ts";

export type EmbedsAccessHookDeps = {
  pool: pg.Pool;
};

/**
 * Handler for `pages.onPagesAccessChanged`: clears `orphaned_at` and `swept_at`
 * for any collection in `pageIds` that is now live (`trashed_at IS NULL`).
 */
export function embedsOnPagesAccessChanged(deps: EmbedsAccessHookDeps): PagesAccessChangedHandler {
  return async (pageIds) => {
    if (pageIds.length === 0) return;
    await runInTx(deps.pool, async (tx) => {
      await clearOrphanedForRestoredCollections(tx, pageIds);
    });
  };
}
