import type pg from "pg";
import {
  PageId,
  SweepOrphanInlineV1,
  type CollectionId,
  type DeriveEmbedsV1,
  type ViewId,
} from "@tn/core/contracts";
import { scoped, type Scoped } from "../../../db/scoped.ts";
import { runInTx } from "../../../db/tx.ts";
import type { Jobs } from "../../../infra/jobs/port.ts";
import type { PageService } from "../pages/public.ts";
import { classify } from "./classify.ts";
import { embedJobCtx } from "./job-ctx.ts";
import { extractPointers, type EmbedPointer } from "./pointers.ts";
import {
  currentEmbeds,
  deleteEmbed,
  hostPageFacts,
  insertEmbed,
  lockInlineCollections,
  pointerBlocks,
  pointerFacts,
  setCollectionOrphaned,
  setSwept,
  setViewOrphaned,
  unclaimedInlineCollections,
  type ExistingEmbedRow,
  type ExtendedPointerFacts,
  type HostPageRow,
} from "./repo.ts";

export type DeriveEmbedsDeps = {
  pool: pg.Pool;
  jobs: Pick<Jobs, "enqueue">;
  pages: Pick<PageService, "restore">;
  now: () => Date;
  newId: () => string;
  /** Removed linked views are deleted for good, so they wait the full grace period. */
  graceSeconds: number;
  /** An inline database only goes to Trash (restorable, undo brings it back), so it waits less. */
  trashDelaySeconds: number;
};

type DesiredEmbed = {
  pointer: EmbedPointer;
  kind: "owned" | "reference";
  facts: ExtendedPointerFacts;
};

type ReconcileResult = {
  orphanedCollections: Array<{ id: CollectionId; orphanedAt: string }>;
  orphanedViews: Array<{ id: ViewId; orphanedAt: string }>;
  collectionsToRestore: CollectionId[];
};

async function processRemovedEmbeds(
  s: Scoped,
  o: {
    pageId: PageId;
    existing: readonly ExistingEmbedRow[];
    desired: ReadonlyMap<ViewId, DesiredEmbed>;
    factsByView: ReadonlyMap<ViewId, ExtendedPointerFacts>;
    now: Date;
  },
): Promise<{
  orphanedCollections: Array<{ id: CollectionId; orphanedAt: string }>;
  orphanedViews: Array<{ id: ViewId; orphanedAt: string }>;
}> {
  const orphanedCollections: Array<{ id: CollectionId; orphanedAt: string }> = [];
  const orphanedViews: Array<{ id: ViewId; orphanedAt: string }> = [];
  const orphanedIso = o.now.toISOString();

  for (const prev of o.existing) {
    const next = o.desired.get(prev.viewId);
    if (next === undefined) {
      await deleteEmbed(s, o.pageId, prev.viewId);
    }
    if (prev.kind !== "owned" || next?.kind === "owned") continue;

    const facts = o.factsByView.get(prev.viewId);
    if (!facts) continue;

    if (facts.hostPageId === o.pageId) {
      await setViewOrphaned(s, prev.viewId, o.now);
      orphanedViews.push({ id: prev.viewId, orphanedAt: orphanedIso });
    } else if (facts.hostPageId === null && facts.isInline && facts.dbPageParentPageId === o.pageId) {
      await setCollectionOrphaned(s, prev.collectionId, o.now);
      orphanedCollections.push({ id: prev.collectionId, orphanedAt: orphanedIso });
    }
  }
  return { orphanedCollections, orphanedViews };
}

function shouldAutoRestore(hostPage: HostPageRow, facts: ExtendedPointerFacts): boolean {
  return (
    hostPage.trashedAt === null &&
    facts.dbPageTrashedAt !== null &&
    facts.sweptAt !== null &&
    facts.sweptAt.getTime() === facts.dbPageTrashedAt.getTime()
  );
}

async function processDesiredEmbeds(
  s: Scoped,
  o: {
    hostPage: HostPageRow;
    desired: ReadonlyMap<ViewId, DesiredEmbed>;
    existingByView: ReadonlyMap<ViewId, ExistingEmbedRow>;
  },
): Promise<CollectionId[]> {
  const collectionsToRestore: CollectionId[] = [];
  for (const [viewId, { pointer, kind, facts }] of o.desired) {
    const prev = o.existingByView.get(viewId);
    if (prev === undefined || prev.kind !== kind || prev.collectionId !== pointer.collectionId) {
      await insertEmbed(s, { pageId: o.hostPage.id, collectionId: pointer.collectionId, viewId, kind });
    }
    if (kind !== "owned") continue;

    if (facts.hostPageId === o.hostPage.id) {
      if (facts.viewOrphanedAt !== null) await setViewOrphaned(s, viewId, null);
    } else {
      if (facts.collectionOrphanedAt !== null) await setCollectionOrphaned(s, pointer.collectionId, null);
      if (shouldAutoRestore(o.hostPage, facts)) collectionsToRestore.push(pointer.collectionId);
    }
  }
  return collectionsToRestore;
}

async function reconcilePageEmbeds(
  s: Scoped,
  pageId: PageId,
  now: Date,
): Promise<ReconcileResult | null> {
  const hostPage = await hostPageFacts(s, pageId);
  if (hostPage === null) return null;

  const [blockRows, existing] = await Promise.all([pointerBlocks(s, pageId), currentEmbeds(s, pageId)]);
  const pointers = extractPointers(blockRows);
  const allViewIds = [...new Set([...pointers.map((p) => p.viewId), ...existing.map((e) => e.viewId)])];
  // Lock before reading the facts, so a concurrent sweep either sees our embed or we see its `swept_at`.
  await lockInlineCollections(s, [...pointers, ...existing].map((p) => p.collectionId));
  const factsByView = await pointerFacts(s, allViewIds);

  const desired = new Map<ViewId, DesiredEmbed>();
  for (const pointer of pointers) {
    const facts = factsByView.get(pointer.viewId);
    const kind = classify(pointer, facts, hostPage);
    if (kind !== "skip" && facts !== undefined) desired.set(pointer.viewId, { pointer, kind, facts });
  }

  const existingByView = new Map(existing.map((e) => [e.viewId, e]));
  const removed = await processRemovedEmbeds(s, { pageId, existing, desired, factsByView, now });
  const collectionsToRestore = await processDesiredEmbeds(s, { hostPage, desired, existingByView });

  // Ordering-safe: an inline DB whose block was removed before its embed was ever derived has no
  // `page_embeds` row to diff, so it keeps its creation-time `orphaned_at`. Sweep it against the
  // CURRENT doc here (the sweep re-checks ownership, so a late claim still wins).
  const claimed = new Set([...desired.values()].filter((d) => d.kind === "owned").map((d) => d.pointer.collectionId));
  const alreadyOrphaned = new Set(removed.orphanedCollections.map((c) => c.id));
  for (const col of await unclaimedInlineCollections(s, pageId)) {
    if (claimed.has(col.id) || alreadyOrphaned.has(col.id)) continue;
    removed.orphanedCollections.push({ id: col.id, orphanedAt: col.orphanedAt.toISOString() });
  }
  return { ...removed, collectionsToRestore };
}

/**
 * Job handler for `derive-embeds`: diffs `blocks` against `page_embeds`, updates `orphaned_at`,
 * enqueues `sweep-orphan-inline` when owned embeds are removed, and auto-restores swept inline DBs.
 */
export function deriveEmbedsHandler(
  deps: DeriveEmbedsDeps,
): (payload: DeriveEmbedsV1, meta: { jobId: string }) => Promise<void> {
  return async (payload, meta) => {
    const now = deps.now();
    const collectionsToRestore = await runInTx(deps.pool, async (tx) => {
      const s = scoped(tx, payload.workspaceId);
      const res = await reconcilePageEmbeds(s, payload.pageId, now);
      if (res === null) return [];

      const enqueueSweep = async (
        collections: ReconcileResult["orphanedCollections"],
        views: ReconcileResult["orphanedViews"],
        delaySeconds: number,
      ): Promise<void> => {
        if (collections.length === 0 && views.length === 0) return;
        const sweepPayload = SweepOrphanInlineV1.parse({
          v: 1,
          workspaceId: payload.workspaceId,
          hostPageId: payload.pageId,
          collections,
          views,
        });
        const startAfter = delaySeconds > 0 ? new Date(now.getTime() + delaySeconds * 1000) : undefined;
        await deps.jobs.enqueue(tx, "sweep-orphan-inline", sweepPayload, startAfter ? { startAfter } : undefined);
      };
      await enqueueSweep(res.orphanedCollections, [], deps.trashDelaySeconds);
      await enqueueSweep([], res.orphanedViews, deps.graceSeconds);
      return res.collectionsToRestore;
    });

    for (const collectionId of collectionsToRestore) {
      const ctx = embedJobCtx({ workspaceId: payload.workspaceId, requestId: meta.jobId, now, newId: deps.newId });
      await deps.pages.restore(ctx, { pageId: PageId.parse(collectionId) });
      await runInTx(deps.pool, async (tx) => {
        const s = scoped(tx, payload.workspaceId);
        await setSwept(s, collectionId, null);
        await setCollectionOrphaned(s, collectionId, null);
      });
    }
  };
}
