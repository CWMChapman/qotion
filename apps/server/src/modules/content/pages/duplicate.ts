import { and, asc, eq, isNull } from "drizzle-orm";
import { CollectionId, PageId, PropertyId, RowId, ViewId } from "@tn/core/contracts";
import type { Scoped } from "../../../db/scoped.ts";
import { enqueueCopiedRelations } from "../rows/relation-sync.ts";
import { duplicateCollectionContents } from "./duplicate-collection.ts";
import { clonePageDoc, type InlineDbMap } from "./duplicate-doc.ts";
import {
  DUPLICATE_MAX_PAGES,
  copyTitle,
  duplicateLinkedViews,
  enqueueDeriveBlocks,
  enqueueDeriveRowSearch,
  insertDuplicatedPageRow,
  trackPage,
  type DuplicateCtx,
  type DuplicateState,
} from "./duplicate-helpers.ts";
import { positionAfter } from "./position.ts";
import { toRow, type PageRow } from "./repo.ts";
import { collections, pages } from "./tables.ts";

export { DUPLICATE_MAX_PAGES };

async function duplicateInlineDatabases(
  s: Scoped,
  o: { ctx: DuplicateCtx; state: DuplicateState; sourcePageId: PageId; targetPageId: PageId; includeChildren: boolean },
): Promise<InlineDbMap> {
  const { ctx, state } = o;
  const inlinePages = await s.tx.orm
    .select({ page: pages, col: collections })
    .from(pages)
    .innerJoin(collections, and(eq(collections.workspaceId, pages.workspaceId), eq(collections.id, pages.id)))
    .where(
      and(
        eq(pages.workspaceId, s.workspaceId),
        eq(pages.parentPageId, o.sourcePageId),
        eq(collections.isInline, true),
        isNull(pages.trashedAt),
      ),
    )
    .orderBy(asc(pages.position), asc(pages.id));

  const map = new Map<CollectionId, { collectionId: CollectionId; viewIdMap: ReadonlyMap<ViewId, ViewId> }>();
  for (const item of inlinePages) {
    const srcColId = CollectionId.parse(item.col.id);
    const newPageId = PageId.parse(ctx.newId());
    const newColId = CollectionId.parse(newPageId);
    trackPage(state, newPageId);

    const srcPage = toRow(item.page);
    await insertDuplicatedPageRow(s, {
      id: newPageId,
      source: srcPage,
      parentType: "page",
      parentPageId: o.targetPageId,
      collectionId: null,
      title: srcPage.title,
      position: srcPage.position,
      actorUserId: ctx.actorUserId,
      at: ctx.at,
    });
    await clonePageDoc(s, { sourcePageId: srcPage.id, targetPageId: newPageId, inlineDbMap: new Map(), linkedViewMap: new Map(), at: ctx.at });
    await enqueueDeriveBlocks(s, ctx.jobs, newPageId);

    const colBundle = await duplicateCollectionContents(s, {
      ctx,
      state,
      sourceCollectionId: srcColId,
      targetCollectionId: newColId,
      targetPage: srcPage,
      includeChildren: o.includeChildren,
      overrideIsInline: true,
      dupChildren: duplicateChildPages,
      dupInline: duplicateInlineDatabases,
    });
    map.set(srcColId, { collectionId: newColId, viewIdMap: colBundle.viewIdMap });
  }
  return map;
}

async function duplicateChildPages(
  s: Scoped,
  o: { ctx: DuplicateCtx; state: DuplicateState; sourceParentId: PageId; targetParentId: PageId; includeChildren: boolean },
): Promise<void> {
  const children = await s.tx.orm
    .select()
    .from(pages)
    .where(and(eq(pages.workspaceId, s.workspaceId), eq(pages.parentPageId, o.sourceParentId), isNull(pages.trashedAt)))
    .orderBy(asc(pages.position), asc(pages.id));

  for (const childRaw of children) {
    const srcChild = toRow(childRaw);
    const [inlineCol] = await s.tx.orm
      .select({ isInline: collections.isInline })
      .from(collections)
      .where(and(eq(collections.workspaceId, s.workspaceId), eq(collections.id, srcChild.id)))
      .limit(1);
    if (inlineCol?.isInline === true) continue;

    await duplicateOnePage(s, {
      ctx: o.ctx,
      state: o.state,
      source: srcChild,
      parentType: "page",
      parentPageId: o.targetParentId,
      title: srcChild.title,
      position: srcChild.position,
      includeChildren: o.includeChildren,
      isFullPageDb: inlineCol !== undefined,
    });
  }
}

async function duplicateOnePage(
  s: Scoped,
  o: {
    ctx: DuplicateCtx;
    state: DuplicateState;
    source: PageRow;
    parentType: "team" | "page";
    parentPageId: PageId | null;
    title: string;
    position: string;
    includeChildren: boolean;
    isFullPageDb: boolean;
  },
): Promise<PageRow> {
  const { ctx, state } = o;
  const newPageId = PageId.parse(ctx.newId());
  trackPage(state, newPageId);

  const inserted = await insertDuplicatedPageRow(s, {
    id: newPageId,
    source: o.source,
    parentType: o.parentType,
    parentPageId: o.parentPageId,
    collectionId: null,
    title: o.title,
    position: o.position,
    actorUserId: ctx.actorUserId,
    at: ctx.at,
  });

  if (o.isFullPageDb) {
    await duplicateCollectionContents(s, {
      ctx,
      state,
      sourceCollectionId: CollectionId.parse(o.source.id),
      targetCollectionId: CollectionId.parse(newPageId),
      targetPage: inserted,
      includeChildren: o.includeChildren,
      dupChildren: duplicateChildPages,
      dupInline: duplicateInlineDatabases,
    });
  }

  const inlineDbMap = await duplicateInlineDatabases(s, { ctx, state, sourcePageId: o.source.id, targetPageId: newPageId, includeChildren: o.includeChildren });
  const linkedViewMap = await duplicateLinkedViews(s, { ctx, sourcePageId: o.source.id, targetPageId: newPageId });
  await clonePageDoc(s, { sourcePageId: o.source.id, targetPageId: newPageId, inlineDbMap, linkedViewMap, at: ctx.at });
  await enqueueDeriveBlocks(s, ctx.jobs, newPageId);

  if (o.includeChildren) {
    await duplicateChildPages(s, { ctx, state, sourceParentId: o.source.id, targetParentId: newPageId, includeChildren: true });
  }
  return inserted;
}

export async function duplicatePageTree(
  s: Scoped,
  ctx: DuplicateCtx,
  o: { source: PageRow; position: string; includeChildren: boolean; isFullPageDb: boolean },
): Promise<{ root: PageRow; copiedIds: PageId[] }> {
  const state: DuplicateState = { copiedIds: [] };
  const parentType = o.source.parentType === "page" ? "page" : "team";
  const root = await duplicateOnePage(s, {
    ctx,
    state,
    source: o.source,
    parentType,
    parentPageId: o.source.parentPageId,
    title: copyTitle(o.source.title),
    position: o.position,
    includeChildren: o.includeChildren,
    isFullPageDb: o.isFullPageDb,
  });
  return { root, copiedIds: state.copiedIds };
}

export async function duplicateRowPage(
  s: Scoped,
  ctx: DuplicateCtx,
  o: {
    source: PageRow;
    collectionId: CollectionId;
    titlePropertyId: PropertyId | null;
    siblings: readonly { id: PageId; position: string }[];
    includeChildren: boolean;
  },
): Promise<{ root: PageRow; copiedIds: PageId[] }> {
  const state: DuplicateState = { copiedIds: [] };
  const newRowId = PageId.parse(ctx.newId());
  trackPage(state, newRowId);

  const newTitle = copyTitle(o.source.title);
  const [raw] = await s.tx.orm
    .select({ properties: pages.properties })
    .from(pages)
    .where(and(eq(pages.workspaceId, s.workspaceId), eq(pages.id, o.source.id)))
    .limit(1);
  const props: Record<string, unknown> =
    raw !== undefined && typeof raw.properties === "object" && raw.properties !== null && !Array.isArray(raw.properties)
      ? { ...raw.properties }
      : {};
  if (o.titlePropertyId !== null) props[o.titlePropertyId] = [{ text: newTitle }];

  const root = await insertDuplicatedPageRow(s, {
    id: newRowId,
    source: o.source,
    parentType: "collection",
    parentPageId: null,
    collectionId: o.collectionId,
    title: newTitle,
    position: positionAfter(o.siblings, o.source.id),
    properties: props,
    actorUserId: ctx.actorUserId,
    at: ctx.at,
  });

  const inlineDbMap = await duplicateInlineDatabases(s, { ctx, state, sourcePageId: o.source.id, targetPageId: newRowId, includeChildren: o.includeChildren });
  const linkedViewMap = await duplicateLinkedViews(s, { ctx, sourcePageId: o.source.id, targetPageId: newRowId });
  await clonePageDoc(s, { sourcePageId: o.source.id, targetPageId: newRowId, inlineDbMap, linkedViewMap, at: ctx.at });
  await enqueueDeriveBlocks(s, ctx.jobs, newRowId);
  await enqueueDeriveRowSearch(s, { jobs: ctx.jobs, collectionId: o.collectionId, rowIds: [RowId.parse(newRowId)] });
  await enqueueCopiedRelations(s, ctx.jobs, { collectionId: o.collectionId, rowId: newRowId, properties: props, grants: ctx.relationGrants ?? new Map() });

  if (o.includeChildren) {
    await duplicateChildPages(s, { ctx, state, sourceParentId: o.source.id, targetParentId: newRowId, includeChildren: true });
  }
  return { root, copiedIds: state.copiedIds };
}
