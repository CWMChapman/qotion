// As in Notion: restoring a deleted inline database from Trash puts its block back in the host page.
import type pg from "pg";
import { scoped } from "../../../db/scoped.ts";
import { runInTx } from "../../../db/tx.ts";
import type { DocWriter } from "../docs/write/public.ts";
import type { PageRestoredHandler } from "../pages/public.ts";
import { restoredBlockFacts } from "./repo.ts";

export type EmbedsPageRestoredDeps = {
  pool: pg.Pool;
  docs: Pick<DocWriter, "placeDatabaseBlock">;
};

/** Handler for `pages.onPageRestored`. The writer leaves a body that still holds the database alone. */
export function embedsOnPageRestored(deps: EmbedsPageRestoredDeps): PageRestoredHandler {
  return async (ctx, pageId) => {
    const facts = await runInTx(deps.pool, (tx) => restoredBlockFacts(scoped(tx, ctx.workspaceId), pageId));
    if (facts === null) return;
    const { hostPageId, ...at } = facts;
    // Its own mutation id: the restore's row already holds the request's.
    const own = { ...ctx, clientMutationId: `${ctx.clientMutationId}:db-block` };
    await deps.docs.placeDatabaseBlock(own, { pageId: hostPageId, databaseId: pageId, ...at });
  };
}
