import type pg from "pg";
import {
  PageId,
  storedViewDeleted,
  type CollectionId,
  type SweepOrphanInlineV1,
  type ViewId,
  type WorkspaceId,
} from "@tn/core/contracts";
import { scoped } from "../../../db/scoped.ts";
import { runInTx } from "../../../db/tx.ts";
import { withWrite, type WriteDeps } from "../../../db/withWrite.ts";
import type { PageService } from "../pages/public.ts";
import { embedJobCtx } from "./job-ctx.ts";
import {
  deleteLinkedView,
  getCollectionForSweep,
  getViewForSweep,
  hasOwnedEmbed,
  hostPageFacts,
  setCollectionOrphaned,
  setSwept,
  setSweptFromTrashedPage,
  setViewOrphaned,
} from "./repo.ts";

export type SweepOrphanInlineDeps = {
  pool: pg.Pool;
  write: WriteDeps;
  pages: Pick<PageService, "trash" | "restore">;
  now: () => Date;
  newId: () => string;
};

class StaleSweepError extends Error {}

async function shouldDeleteView(
  deps: SweepOrphanInlineDeps,
  o: { workspaceId: WorkspaceId; hostPageId: PageId; viewId: ViewId; expectedOrphanedAt: Date },
): Promise<boolean> {
  return runInTx(deps.pool, async (tx) => {
    const s = scoped(tx, o.workspaceId);
    const view = await getViewForSweep(s, o.viewId);
    if (!view || view.orphanedAt === null || view.orphanedAt.getTime() !== o.expectedOrphanedAt.getTime()) {
      return false;
    }
    if (view.hostPageId !== o.hostPageId || (await hasOwnedEmbed(s, { kind: "view", viewId: o.viewId }))) {
      await setViewOrphaned(s, o.viewId, null);
      return false;
    }
    return true;
  });
}

async function sweepOneView(
  deps: SweepOrphanInlineDeps,
  o: { workspaceId: WorkspaceId; hostPageId: PageId; viewId: ViewId; expectedOrphanedAt: Date; now: Date; requestId: string },
): Promise<void> {
  if (!(await shouldDeleteView(deps, o))) return;

  const ctx = embedJobCtx({ workspaceId: o.workspaceId, requestId: o.requestId, now: o.now, newId: deps.newId });
  try {
    await withWrite(deps.write, ctx, {
      intent: { verb: "view.delete", targetType: "view", targetId: o.viewId },
      run: async (_tx, s) => {
        const host = await hostPageFacts(s, o.hostPageId);
        if (!host) throw new StaleSweepError();
        const deleted = await deleteLinkedView(s, {
          viewId: o.viewId,
          hostPageId: o.hostPageId,
          orphanedAt: o.expectedOrphanedAt,
        });
        if (!deleted) throw new StaleSweepError();

        const event = storedViewDeleted(host.teamId, {
          collectionId: deleted.collectionId,
          viewId: o.viewId,
          hostPageId: o.hostPageId,
        });
        const activity = {
          verb: "view.delete",
          targetType: "view",
          targetId: o.viewId,
          teamId: host.teamId,
          event,
          diff: { v: 1, reason: "embed_sweep" },
        };
        return { result: undefined, activity };
      },
      replay: async () => undefined,
    });
  } catch (err) {
    if (err instanceof StaleSweepError) return;
    throw err;
  }
}

async function shouldTrashCollection(
  deps: SweepOrphanInlineDeps,
  o: { workspaceId: WorkspaceId; hostPageId: PageId; collectionId: CollectionId; expectedOrphanedAt: Date },
): Promise<boolean> {
  return runInTx(deps.pool, async (tx) => {
    const s = scoped(tx, o.workspaceId);
    const col = await getCollectionForSweep(s, o.collectionId);
    if (!col || col.orphanedAt === null || col.orphanedAt.getTime() !== o.expectedOrphanedAt.getTime() || col.trashedAt !== null) {
      return false;
    }
    if (!col.isInline || col.parentPageId !== o.hostPageId || (await hasOwnedEmbed(s, { kind: "collection", collectionId: o.collectionId }))) {
      await setCollectionOrphaned(s, o.collectionId, null);
      return false;
    }
    return true;
  });
}

async function sweepOneCollection(
  deps: SweepOrphanInlineDeps,
  o: { workspaceId: WorkspaceId; hostPageId: PageId; collectionId: CollectionId; expectedOrphanedAt: Date; now: Date; requestId: string },
): Promise<void> {
  if (!(await shouldTrashCollection(deps, o))) return;

  const ctx = embedJobCtx({ workspaceId: o.workspaceId, requestId: o.requestId, now: o.now, newId: deps.newId });
  await deps.pages.trash(ctx, { pageId: PageId.parse(o.collectionId) });
  const reclaimed = await runInTx(deps.pool, async (tx) => {
    const s = scoped(tx, o.workspaceId);
    await setSweptFromTrashedPage(s, o.collectionId);
    return hasOwnedEmbed(s, { kind: "collection", collectionId: o.collectionId });
  });
  // An undo derived while the page was being trashed saw no `swept_at` and will not run again: restore here.
  if (!reclaimed) return;
  const undo = embedJobCtx({ workspaceId: o.workspaceId, requestId: o.requestId, now: o.now, newId: deps.newId });
  await deps.pages.restore(undo, { pageId: PageId.parse(o.collectionId) });
  await runInTx(deps.pool, async (tx) => {
    const s = scoped(tx, o.workspaceId);
    await setSwept(s, o.collectionId, null);
    await setCollectionOrphaned(s, o.collectionId, null);
  });
}

/**
 * Job handler for `sweep-orphan-inline`: deletes orphaned linked views via `withWrite` (system actor)
 * and trashes orphaned inline DB pages via `pages.trash` (system actor), setting `collections.swept_at`.
 */
export function sweepOrphanInlineHandler(
  deps: SweepOrphanInlineDeps,
): (payload: SweepOrphanInlineV1, meta: { jobId: string }) => Promise<void> {
  return async (payload, meta) => {
    const now = deps.now();
    for (const item of payload.views) {
      await sweepOneView(deps, {
        workspaceId: payload.workspaceId,
        hostPageId: payload.hostPageId,
        viewId: item.id,
        expectedOrphanedAt: new Date(item.orphanedAt),
        now,
        requestId: meta.jobId,
      });
    }
    for (const item of payload.collections) {
      await sweepOneCollection(deps, {
        workspaceId: payload.workspaceId,
        hostPageId: payload.hostPageId,
        collectionId: item.id,
        expectedOrphanedAt: new Date(item.orphanedAt),
        now,
        requestId: meta.jobId,
      });
    }
  };
}
