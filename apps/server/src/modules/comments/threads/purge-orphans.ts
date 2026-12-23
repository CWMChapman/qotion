import type pg from "pg";
import type { PageId, WorkspaceId } from "@tn/core/contracts";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { runInTx } from "../../../db/tx.ts";
import type { PagesPort } from "../../content/index.ts";
import { deleteMentionsForPages, listMentionPageBatch, purgeExpiredTombstones } from "../mentions/repo.ts";
import { deleteThreadsForPages, listThreadPageBatch, type ThreadPagePair } from "./queries.ts";

export const TOMBSTONE_TTL_MS = 24 * 60 * 60 * 1000;
const BATCH = 500;

export type CommentsPurgeOrphansDeps = {
  pool: pg.Pool;
  orm: NodePgDatabase;
  pages: Pick<PagesPort, "existing">;
  now: () => Date;
};

function groupByWorkspace(pairs: readonly ThreadPagePair[]): Map<WorkspaceId, PageId[]> {
  const byWs = new Map<WorkspaceId, PageId[]>();
  for (const pair of pairs) {
    const list = byWs.get(pair.workspaceId) ?? [];
    list.push(pair.pageId);
    byWs.set(pair.workspaceId, list);
  }
  return byWs;
}

type PageBatchLister = (orm: NodePgDatabase, opts: { after: ThreadPagePair | null; limit: number }) => Promise<ThreadPagePair[]>;

async function purgeGonePages(deps: CommentsPurgeOrphansDeps, list: PageBatchLister): Promise<void> {
  let after: ThreadPagePair | null = null;
  for (;;) {
    const batch = await list(deps.orm, { after, limit: BATCH });
    if (batch.length === 0) break;
    const missing: Array<{ workspaceId: WorkspaceId; pageIds: PageId[] }> = [];
    for (const [workspaceId, pageIds] of groupByWorkspace(batch)) {
      const live = await deps.pages.existing(workspaceId, pageIds);
      const gone = pageIds.filter((id) => !live.has(id));
      if (gone.length > 0) missing.push({ workspaceId, pageIds: gone });
    }
    if (missing.length > 0) {
      await runInTx(deps.pool, async (tx) => {
        for (const entry of missing) {
          await deleteThreadsForPages(tx, entry);
          await deleteMentionsForPages(tx, entry);
        }
      });
    }
    after = batch[batch.length - 1] ?? null;
    if (batch.length < BATCH) break;
  }
}

/**
 * Deletes comment threads (and cascading comments/mentions) of hard-deleted pages, body mentions of
 * hard-deleted pages that never had threads, plus body-mention tombstones older than 24 hours.
 */
export function commentsPurgeOrphansJob(deps: CommentsPurgeOrphansDeps): () => Promise<void> {
  return async () => {
    await purgeGonePages(deps, listThreadPageBatch);
    await purgeGonePages(deps, listMentionPageBatch);

    const cutoff = new Date(deps.now().getTime() - TOMBSTONE_TTL_MS);
    await runInTx(deps.pool, async (tx) => {
      await purgeExpiredTombstones(tx, cutoff);
    });
  };
}
