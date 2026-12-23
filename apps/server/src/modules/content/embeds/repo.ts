import { and, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { CollectionId, PageId, TeamId, ViewId } from "@tn/core/contracts";
import type { Scoped } from "../../../db/scoped.ts";
import type { WriteTx } from "../../../db/tx.ts";
import { teams } from "../../workspaces/tables.ts";
import { blocks } from "../docs/tables.ts";
import { pages } from "../pages/tables.ts";
import { collections, pageEmbeds, views } from "../schema/tables.ts";
import type { PointerFacts } from "./classify.ts";
import type { BlockRowLike } from "./pointers.ts";

const TeamVisibility = z.enum(["open", "closed", "private"]);
const EmbedKindSchema = z.enum(["owned", "reference"]);

export type HostPageRow = {
  id: PageId;
  teamId: TeamId;
  trashedAt: Date | null;
};

export type ExistingEmbedRow = {
  viewId: ViewId;
  collectionId: CollectionId;
  kind: "owned" | "reference";
};

export type ExtendedPointerFacts = PointerFacts & {
  viewOrphanedAt: Date | null;
  collectionOrphanedAt: Date | null;
  sweptAt: Date | null;
  dbPageTrashedAt: Date | null;
};

export async function pointerBlocks(s: Scoped, pageId: PageId): Promise<BlockRowLike[]> {
  return s.tx.orm
    .select({ id: blocks.id, type: blocks.type, props: blocks.props })
    .from(blocks)
    .where(and(eq(blocks.workspaceId, s.workspaceId), eq(blocks.pageId, pageId), eq(blocks.type, "databaseView")));
}

export async function hostPageFacts(s: Scoped, pageId: PageId): Promise<HostPageRow | null> {
  const [row] = await s.tx.orm
    .select({ id: pages.id, teamId: pages.teamId, trashedAt: pages.trashedAt })
    .from(pages)
    .where(and(eq(pages.workspaceId, s.workspaceId), eq(pages.id, pageId)))
    .limit(1);
  if (!row) return null;
  return { id: PageId.parse(row.id), teamId: TeamId.parse(row.teamId), trashedAt: row.trashedAt };
}

export async function currentEmbeds(s: Scoped, pageId: PageId): Promise<ExistingEmbedRow[]> {
  const rows = await s.tx.orm
    .select({ viewId: pageEmbeds.viewId, collectionId: pageEmbeds.collectionId, kind: pageEmbeds.kind })
    .from(pageEmbeds)
    .where(and(eq(pageEmbeds.workspaceId, s.workspaceId), eq(pageEmbeds.pageId, pageId)));
  return rows.map((r) => ({
    viewId: ViewId.parse(r.viewId),
    collectionId: CollectionId.parse(r.collectionId),
    kind: EmbedKindSchema.parse(r.kind),
  }));
}

export async function insertEmbed(
  s: Scoped,
  input: { pageId: PageId; collectionId: CollectionId; viewId: ViewId; kind: "owned" | "reference" },
): Promise<void> {
  await s.tx.orm
    .insert(pageEmbeds)
    .values({
      workspaceId: s.workspaceId,
      pageId: input.pageId,
      collectionId: input.collectionId,
      viewId: input.viewId,
      kind: input.kind,
    })
    .onConflictDoUpdate({
      target: [pageEmbeds.workspaceId, pageEmbeds.pageId, pageEmbeds.viewId],
      set: { collectionId: input.collectionId, kind: input.kind },
    });
}

export async function deleteEmbed(s: Scoped, pageId: PageId, viewId: ViewId): Promise<void> {
  await s.tx.orm
    .delete(pageEmbeds)
    .where(and(eq(pageEmbeds.workspaceId, s.workspaceId), eq(pageEmbeds.pageId, pageId), eq(pageEmbeds.viewId, viewId)));
}

export async function pointerFacts(s: Scoped, viewIds: readonly ViewId[]): Promise<Map<ViewId, ExtendedPointerFacts>> {
  const map = new Map<ViewId, ExtendedPointerFacts>();
  if (viewIds.length === 0) return map;

  const rows = await s.tx.orm
    .select({
      viewId: views.id,
      viewCollectionId: views.collectionId,
      hostPageId: views.hostPageId,
      viewOrphanedAt: views.orphanedAt,
      isInline: collections.isInline,
      collectionOrphanedAt: collections.orphanedAt,
      sweptAt: collections.sweptAt,
      dbPageParentPageId: pages.parentPageId,
      dbPageTeamId: pages.teamId,
      dbPageTrashedAt: pages.trashedAt,
      dbPageTeamVisibility: teams.visibility,
    })
    .from(views)
    .innerJoin(collections, and(eq(collections.workspaceId, views.workspaceId), eq(collections.id, views.collectionId)))
    .innerJoin(pages, and(eq(pages.workspaceId, collections.workspaceId), eq(pages.id, collections.id)))
    .innerJoin(teams, and(eq(teams.workspaceId, pages.workspaceId), eq(teams.id, pages.teamId)))
    .where(and(eq(views.workspaceId, s.workspaceId), inArray(views.id, [...viewIds])));

  for (const r of rows) {
    const viewId = ViewId.parse(r.viewId);
    map.set(viewId, {
      viewId,
      viewCollectionId: CollectionId.parse(r.viewCollectionId),
      hostPageId: r.hostPageId === null ? null : PageId.parse(r.hostPageId),
      viewOrphanedAt: r.viewOrphanedAt,
      isInline: r.isInline,
      collectionOrphanedAt: r.collectionOrphanedAt,
      sweptAt: r.sweptAt,
      dbPageParentPageId: r.dbPageParentPageId === null ? null : PageId.parse(r.dbPageParentPageId),
      dbPageTeamId: TeamId.parse(r.dbPageTeamId),
      dbPageTrashedAt: r.dbPageTrashedAt,
      dbPageTeamVisibility: TeamVisibility.parse(r.dbPageTeamVisibility),
    });
  }
  return map;
}

/** Row-locks the inline collections among `ids` until commit; id order avoids deadlocks. */
export async function lockInlineCollections(s: Scoped, ids: readonly CollectionId[]): Promise<void> {
  if (ids.length === 0) return;
  await s.tx.orm
    .select({ id: collections.id })
    .from(collections)
    .where(and(eq(collections.workspaceId, s.workspaceId), eq(collections.isInline, true), inArray(collections.id, [...ids])))
    .orderBy(collections.id)
    .for("no key update");
}

export async function setViewOrphaned(s: Scoped, viewId: ViewId, orphanedAt: Date | null): Promise<void> {
  await s.tx.orm
    .update(views)
    .set({ orphanedAt })
    .where(and(eq(views.workspaceId, s.workspaceId), eq(views.id, viewId)));
}

export async function setCollectionOrphaned(s: Scoped, collectionId: CollectionId, orphanedAt: Date | null): Promise<void> {
  await s.tx.orm
    .update(collections)
    .set({ orphanedAt })
    .where(and(eq(collections.workspaceId, s.workspaceId), eq(collections.id, collectionId)));
}

/**
 * Inline DBs created under `pageId` that no owned embed has ever claimed (`orphaned_at` still set
 * from creation) and that are neither trashed nor swept. Used to orphan them when their block is
 * already gone from the doc before the embed was derived.
 */
export async function unclaimedInlineCollections(
  s: Scoped,
  pageId: PageId,
): Promise<Array<{ id: CollectionId; orphanedAt: Date }>> {
  const rows = await s.tx.orm
    .select({ id: collections.id, orphanedAt: collections.orphanedAt })
    .from(collections)
    .innerJoin(pages, and(eq(pages.workspaceId, collections.workspaceId), eq(pages.id, collections.id)))
    .where(
      and(
        eq(collections.workspaceId, s.workspaceId),
        eq(collections.isInline, true),
        eq(pages.parentPageId, pageId),
        isNull(pages.trashedAt),
        isNull(collections.sweptAt),
        isNotNull(collections.orphanedAt),
      ),
    );
  return rows.flatMap((r) => (r.orphanedAt === null ? [] : [{ id: CollectionId.parse(r.id), orphanedAt: r.orphanedAt }]));
}

/**
 * Remembers where each inline database's block sits in `pageId`'s derived blocks, and which view it shows
 * (kept once the block is gone). An empty previous-sibling id means it was first; null means never seen.
 * Rows that already hold these values are not rewritten, so ordinary body saves do not lock them.
 */
export async function saveHostAnchors(s: Scoped, pageId: PageId): Promise<void> {
  await s.tx.orm.execute(sql`
    WITH seen AS (
      SELECT c.id, b.parent_block_id, b.props->>'viewId' AS view_id, COALESCE((
          SELECT p.id FROM blocks p
          WHERE p.workspace_id = b.workspace_id AND p.page_id = b.page_id
            AND p.parent_block_id IS NOT DISTINCT FROM b.parent_block_id AND p.ord < b.ord
          ORDER BY p.ord DESC LIMIT 1
        ), '') AS after_block_id
      FROM blocks b
      JOIN collections c ON c.workspace_id = b.workspace_id AND c.id = b.props->>'databaseId' AND c.is_inline
      JOIN pages d ON d.workspace_id = c.workspace_id AND d.id = c.id AND d.parent_page_id = b.page_id
      WHERE b.workspace_id = ${s.workspaceId} AND b.page_id = ${pageId} AND b.type = 'databaseView'
    )
    UPDATE collections c
    SET anchor_parent_block_id = seen.parent_block_id,
        anchor_after_block_id = seen.after_block_id,
        anchor_view_id = seen.view_id
    FROM seen
    WHERE c.workspace_id = ${s.workspaceId} AND c.id = seen.id
      AND (c.anchor_parent_block_id, c.anchor_after_block_id, c.anchor_view_id)
        IS DISTINCT FROM (seen.parent_block_id, seen.after_block_id, seen.view_id)
  `);
}

/** The block to put back for a restored inline database; null for any other page. */
export async function restoredBlockFacts(
  s: Scoped,
  pageId: PageId,
): Promise<{ hostPageId: PageId; viewId: ViewId; afterBlockId: string | null | undefined; parentBlockId: string | null } | null> {
  const [row] = await s.tx.orm
    .select({
      hostPageId: pages.parentPageId,
      viewId: views.id,
      afterBlockId: collections.anchorAfterBlockId,
      parentBlockId: collections.anchorParentBlockId,
    })
    .from(collections)
    .innerJoin(pages, and(eq(pages.workspaceId, collections.workspaceId), eq(pages.id, collections.id)))
    .innerJoin(views, and(eq(views.workspaceId, collections.workspaceId), eq(views.collectionId, collections.id)))
    .where(
      and(
        eq(collections.workspaceId, s.workspaceId),
        eq(collections.id, pageId),
        eq(collections.isInline, true),
        eq(pages.parentType, "page"),
        isNull(pages.trashedAt),
        isNull(views.hostPageId),
      ),
    )
    // The view the block showed, else the database's first.
    .orderBy(sql`${views.id} IS NOT DISTINCT FROM ${collections.anchorViewId} DESC`, views.position)
    .limit(1);
  if (!row || row.hostPageId === null) return null;
  return {
    hostPageId: PageId.parse(row.hostPageId),
    viewId: ViewId.parse(row.viewId),
    afterBlockId: row.afterBlockId === "" ? null : (row.afterBlockId ?? undefined),
    parentBlockId: row.parentBlockId,
  };
}

export async function setSwept(s: Scoped, collectionId: CollectionId, sweptAt: Date | null): Promise<void> {
  await s.tx.orm
    .update(collections)
    .set({ sweptAt })
    .where(and(eq(collections.workspaceId, s.workspaceId), eq(collections.id, collectionId)));
}

export async function setSweptFromTrashedPage(s: Scoped, collectionId: CollectionId): Promise<void> {
  await s.tx.orm
    .update(collections)
    .set({
      sweptAt: sql`(SELECT ${pages.trashedAt} FROM ${pages} WHERE ${pages.workspaceId} = ${s.workspaceId} AND ${pages.id} = ${collectionId})`,
    })
    .where(and(eq(collections.workspaceId, s.workspaceId), eq(collections.id, collectionId)));
}

export async function hasOwnedEmbed(
  s: Scoped,
  target: { kind: "view"; viewId: ViewId } | { kind: "collection"; collectionId: CollectionId },
): Promise<boolean> {
  if (target.kind === "view") {
    const [row] = await s.tx.orm
      .select({ viewId: pageEmbeds.viewId })
      .from(pageEmbeds)
      .where(and(eq(pageEmbeds.workspaceId, s.workspaceId), eq(pageEmbeds.viewId, target.viewId), eq(pageEmbeds.kind, "owned")))
      .limit(1);
    return row !== undefined;
  }

  const [row] = await s.tx.orm
    .select({ viewId: pageEmbeds.viewId })
    .from(pageEmbeds)
    .innerJoin(views, and(eq(views.workspaceId, pageEmbeds.workspaceId), eq(views.id, pageEmbeds.viewId)))
    .where(
      and(
        eq(pageEmbeds.workspaceId, s.workspaceId),
        eq(pageEmbeds.collectionId, target.collectionId),
        eq(pageEmbeds.kind, "owned"),
        isNull(views.hostPageId),
      ),
    )
    .limit(1);
  return row !== undefined;
}

export async function getViewForSweep(
  s: Scoped,
  viewId: ViewId,
): Promise<{ id: ViewId; collectionId: CollectionId; hostPageId: PageId | null; orphanedAt: Date | null } | null> {
  const [row] = await s.tx.orm
    .select({ id: views.id, collectionId: views.collectionId, hostPageId: views.hostPageId, orphanedAt: views.orphanedAt })
    .from(views)
    .where(and(eq(views.workspaceId, s.workspaceId), eq(views.id, viewId)))
    .limit(1);
  if (!row) return null;
  return {
    id: ViewId.parse(row.id),
    collectionId: CollectionId.parse(row.collectionId),
    hostPageId: row.hostPageId === null ? null : PageId.parse(row.hostPageId),
    orphanedAt: row.orphanedAt,
  };
}

export async function deleteLinkedView(
  s: Scoped,
  input: { viewId: ViewId; hostPageId: PageId; orphanedAt: Date },
): Promise<{ collectionId: CollectionId } | null> {
  const [deleted] = await s.tx.orm
    .delete(views)
    .where(
      and(
        eq(views.workspaceId, s.workspaceId),
        eq(views.id, input.viewId),
        eq(views.hostPageId, input.hostPageId),
        eq(views.orphanedAt, input.orphanedAt),
      ),
    )
    .returning({ collectionId: views.collectionId });
  return deleted ? { collectionId: CollectionId.parse(deleted.collectionId) } : null;
}

export async function getCollectionForSweep(
  s: Scoped,
  collectionId: CollectionId,
): Promise<{ isInline: boolean; orphanedAt: Date | null; parentPageId: PageId | null; trashedAt: Date | null } | null> {
  const [row] = await s.tx.orm
    .select({
      isInline: collections.isInline,
      orphanedAt: collections.orphanedAt,
      parentPageId: pages.parentPageId,
      trashedAt: pages.trashedAt,
    })
    .from(collections)
    .innerJoin(pages, and(eq(pages.workspaceId, collections.workspaceId), eq(pages.id, collections.id)))
    .where(and(eq(collections.workspaceId, s.workspaceId), eq(collections.id, collectionId)))
    .limit(1);
  if (!row) return null;
  return {
    isInline: row.isInline,
    orphanedAt: row.orphanedAt,
    parentPageId: row.parentPageId === null ? null : PageId.parse(row.parentPageId),
    trashedAt: row.trashedAt,
  };
}

export async function clearOrphanedForRestoredCollections(tx: WriteTx, pageIds: readonly PageId[]): Promise<void> {
  if (pageIds.length === 0) return;
  await tx.orm
    .update(collections)
    .set({ orphanedAt: null, sweptAt: null })
    .where(
      and(
        inArray(collections.id, [...pageIds]),
        or(isNotNull(collections.orphanedAt), isNotNull(collections.sweptAt)),
        sql`EXISTS (SELECT 1 FROM ${pages} WHERE ${pages.workspaceId} = ${collections.workspaceId} AND ${pages.id} = ${collections.id} AND ${pages.trashedAt} IS NULL)`,
      ),
    );
}
