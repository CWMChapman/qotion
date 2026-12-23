import { and, asc, eq, isNull } from "drizzle-orm";
import {
  CollectionId,
  PageId,
  PropertyDef,
  PropertyId,
  RowId,
  UserId,
  ViewId,
  type Collection,
  type Property,
  type View,
} from "@tn/core/contracts";
import { relatedOf } from "@tn/core/domain";
import type { Scoped } from "../../../db/scoped.ts";
import { AppError } from "../../../errors.ts";
import { collectionProperties, views } from "../schema/tables.ts";
import { insertView, toView } from "../views/repo.ts";
import { clonePageDoc, remapViewConfigProperties, type InlineDbMap } from "./duplicate-doc.ts";
import {
  duplicateLinkedViews,
  enqueueDeriveBlocks,
  enqueueDeriveRowSearch,
  insertDuplicatedPageRow,
  remapRowProperties,
  trackPage,
  type DuplicateCtx,
  type DuplicateState,
} from "./duplicate-helpers.ts";
import { toRow, type PageRow } from "./repo.ts";
import { collections, pages } from "./tables.ts";

async function copyCollectionProps(
  s: Scoped,
  o: { ctx: DuplicateCtx; sourceCollectionId: CollectionId; targetCollectionId: CollectionId },
): Promise<{ propIdMap: Map<PropertyId, PropertyId>; wireProps: Property[]; selfRelations: PropertyId[] }> {
  const propRows = await s.tx.orm
    .select()
    .from(collectionProperties)
    .where(
      and(
        eq(collectionProperties.workspaceId, s.workspaceId),
        eq(collectionProperties.collectionId, o.sourceCollectionId),
        isNull(collectionProperties.deletedAt),
      ),
    )
    .orderBy(asc(collectionProperties.position), asc(collectionProperties.id));

  const propIdMap = new Map<PropertyId, PropertyId>(propRows.map((p) => [PropertyId.parse(p.id), PropertyId.parse(o.ctx.newId())]));
  const wireProps: Property[] = [];
  const selfRelations: PropertyId[] = [];
  const selfRelationIds = new Set(
    propRows.map((p) => PropertyDef.parse(p.def)).flatMap((d) => (d.type === "relation" && d.config.targetCollectionId === o.sourceCollectionId ? [d.id] : [])),
  );
  for (const p of propRows) {
    const newPropId = propIdMap.get(PropertyId.parse(p.id)) ?? PropertyId.parse(p.id);
    const source = PropertyDef.parse(p.def);
    const newDef = copiedDef(source, { newPropId, propIdMap, selfRelationIds, ...o });
    if (source.type === "relation" && source.config.targetCollectionId === o.sourceCollectionId) selfRelations.push(newPropId);
    await s.tx.orm.insert(collectionProperties).values({
      workspaceId: s.workspaceId,
      id: newPropId,
      collectionId: o.targetCollectionId,
      def: newDef,
      position: p.position,
    });
    wireProps.push({ collectionId: o.targetCollectionId, def: newDef, position: p.position, version: 1 });
  }
  return { propIdMap, wireProps, selfRelations };
}

type Copy = { newPropId: PropertyId; propIdMap: ReadonlyMap<PropertyId, PropertyId>; selfRelationIds: ReadonlySet<PropertyId>; sourceCollectionId: CollectionId; targetCollectionId: CollectionId };

type RollupConfig = Extract<PropertyDef, { type: "rollup" }>["config"];

/** The relation is the copy's own; the property it reads too when the relation links this database. */
function copiedRollup(config: RollupConfig, o: Copy): RollupConfig {
  const relationPropertyId = o.propIdMap.get(config.relationPropertyId) ?? config.relationPropertyId;
  const targetPropertyId = o.selfRelationIds.has(config.relationPropertyId) ? (o.propIdMap.get(config.targetPropertyId) ?? config.targetPropertyId) : config.targetPropertyId;
  return { ...config, relationPropertyId, targetPropertyId };
}

/** A relation to this database follows the copy (pair included); one to another database keeps its target, one-way. */
function copiedDef(def: PropertyDef, o: Copy): PropertyDef {
  if (def.type === "rollup") return { ...def, id: o.newPropId, config: copiedRollup(def.config, o) };
  if (def.type !== "relation") return { ...def, id: o.newPropId };
  const self = def.config.targetCollectionId === o.sourceCollectionId;
  const paired = self && def.config.pair !== null ? o.propIdMap.get(def.config.pair.propertyId) : undefined;
  const config = { ...def.config, targetCollectionId: self ? o.targetCollectionId : def.config.targetCollectionId, pair: paired === undefined ? null : { propertyId: paired } };
  return { ...def, id: o.newPropId, config };
}

/** Links between rows of the copied database point at the copies; links to rows left behind are dropped. */
function remapSelfLinks(properties: Record<string, unknown>, selfRelations: readonly PropertyId[], rowIdMap: ReadonlyMap<PageId, PageId>) {
  for (const id of selfRelations) {
    if (properties[id] === undefined) continue;
    properties[id] = relatedOf(properties[id]).flatMap((rowId) => rowIdMap.get(rowId) ?? []);
  }
  return properties;
}

/** New ids for the database's templates, minted up front: view configs and the database default point at them. */
async function mapTemplateIds(s: Scoped, ctx: DuplicateCtx, sourceCollectionId: CollectionId): Promise<Map<PageId, PageId>> {
  const rows = await s.tx.orm
    .select({ id: pages.id })
    .from(pages)
    .where(and(eq(pages.workspaceId, s.workspaceId), eq(pages.collectionId, sourceCollectionId), eq(pages.parentType, "template")));
  return new Map(rows.map((r) => [PageId.parse(r.id), PageId.parse(ctx.newId())]));
}

async function copyCollectionViews(
  s: Scoped,
  o: { ctx: DuplicateCtx; sourceCollectionId: CollectionId; targetCollectionId: CollectionId; propIdMap: ReadonlyMap<PropertyId, PropertyId>; templateIdMap: ReadonlyMap<PageId, PageId> },
): Promise<{ viewIdMap: Map<ViewId, ViewId>; wireViews: View[] }> {
  const viewRows = await s.tx.orm
    .select()
    .from(views)
    .where(and(eq(views.workspaceId, s.workspaceId), eq(views.collectionId, o.sourceCollectionId), isNull(views.hostPageId)))
    .orderBy(asc(views.position), asc(views.id));

  const viewIdMap = new Map<ViewId, ViewId>();
  const wireViews: View[] = [];
  const createdBy = UserId.parse(o.ctx.actorUserId);
  for (const v of viewRows) {
    const newViewId = ViewId.parse(o.ctx.newId());
    const config = remapViewConfigProperties(v.config, newViewId, o.propIdMap);
    if (config.defaultTemplateId != null) {
      const mapped = o.templateIdMap.get(config.defaultTemplateId);
      if (mapped === undefined) delete config.defaultTemplateId;
      else config.defaultTemplateId = mapped;
    }
    const insertedView = await insertView(s, {
      id: newViewId,
      collectionId: o.targetCollectionId,
      hostPageId: null,
      config,
      position: v.position,
      createdBy,
      at: o.ctx.at,
    });
    wireViews.push(toView(insertedView));
    viewIdMap.set(ViewId.parse(v.id), newViewId);
  }
  return { viewIdMap, wireViews };
}

export type ChildDupCallback = (
  s: Scoped,
  o: { ctx: DuplicateCtx; state: DuplicateState; sourceParentId: PageId; targetParentId: PageId; includeChildren: boolean },
) => Promise<void>;

export type InlineDupCallback = (
  s: Scoped,
  o: { ctx: DuplicateCtx; state: DuplicateState; sourcePageId: PageId; targetPageId: PageId; includeChildren: boolean },
) => Promise<InlineDbMap>;

async function copyCollectionRows(
  s: Scoped,
  o: {
    ctx: DuplicateCtx;
    state: DuplicateState;
    sourceCollectionId: CollectionId;
    targetCollectionId: CollectionId;
    propIdMap: ReadonlyMap<PropertyId, PropertyId>;
    templateIdMap: ReadonlyMap<PageId, PageId>;
    includeChildren: boolean;
    selfRelations: readonly PropertyId[];
    dupChildren: ChildDupCallback;
    dupInline: InlineDupCallback;
  },
): Promise<void> {
  const { ctx, state } = o;
  const rowRecords = await s.tx.orm
    .select()
    .from(pages)
    .where(and(eq(pages.workspaceId, s.workspaceId), eq(pages.collectionId, o.sourceCollectionId), isNull(pages.trashedAt)))
    .orderBy(asc(pages.position), asc(pages.id));

  const newRowIds: RowId[] = [];
  const rowIdMap = new Map(rowRecords.map((r) => [PageId.parse(r.id), o.templateIdMap.get(PageId.parse(r.id)) ?? PageId.parse(ctx.newId())]));
  for (const rawRow of rowRecords) {
    const srcRow = toRow(rawRow);
    const newRowId = rowIdMap.get(srcRow.id) ?? PageId.parse(ctx.newId());
    trackPage(state, newRowId);
    if (!srcRow.isTemplate) newRowIds.push(RowId.parse(newRowId));

    await insertDuplicatedPageRow(s, {
      id: newRowId,
      source: srcRow,
      parentType: srcRow.isTemplate ? "template" : "collection",
      parentPageId: null,
      collectionId: o.targetCollectionId,
      title: srcRow.title,
      position: srcRow.position,
      properties: remapSelfLinks(remapRowProperties(rawRow.properties, o.propIdMap), o.selfRelations, rowIdMap),
      actorUserId: ctx.actorUserId,
      at: ctx.at,
    });
    const inlineDbMap = await o.dupInline(s, { ctx, state, sourcePageId: srcRow.id, targetPageId: newRowId, includeChildren: o.includeChildren });
    const linkedViewMap = await duplicateLinkedViews(s, { ctx, sourcePageId: srcRow.id, targetPageId: newRowId });
    await clonePageDoc(s, { sourcePageId: srcRow.id, targetPageId: newRowId, inlineDbMap, linkedViewMap, at: ctx.at });
    await enqueueDeriveBlocks(s, ctx.jobs, newRowId);
    if (o.includeChildren) {
      await o.dupChildren(s, { ctx, state, sourceParentId: srcRow.id, targetParentId: newRowId, includeChildren: true });
    }
  }
  if (newRowIds.length > 0) {
    await enqueueDeriveRowSearch(s, { jobs: ctx.jobs, collectionId: o.targetCollectionId, rowIds: newRowIds });
  }
}

export async function duplicateCollectionContents(
  s: Scoped,
  o: {
    ctx: DuplicateCtx;
    state: DuplicateState;
    sourceCollectionId: CollectionId;
    targetCollectionId: CollectionId;
    targetPage: PageRow;
    includeChildren: boolean;
    overrideIsInline?: boolean;
    dupChildren: ChildDupCallback;
    dupInline: InlineDupCallback;
  },
): Promise<{ collection: Collection; properties: Property[]; views: View[]; viewIdMap: Map<ViewId, ViewId> }> {
  const { ctx } = o;
  const [srcCol] = await s.tx.orm
    .select()
    .from(collections)
    .where(and(eq(collections.workspaceId, s.workspaceId), eq(collections.id, o.sourceCollectionId)))
    .limit(1);
  if (srcCol === undefined) throw new AppError("NOT_FOUND");

  const isInline = o.overrideIsInline ?? srcCol.isInline;
  const templateIdMap = await mapTemplateIds(s, ctx, o.sourceCollectionId);
  const sourceDefault = srcCol.defaultTemplateId === null ? undefined : templateIdMap.get(PageId.parse(srcCol.defaultTemplateId));
  await s.tx.orm.insert(collections).values({
    workspaceId: s.workspaceId,
    id: o.targetCollectionId,
    isInline,
    description: srcCol.description,
    descriptionHidden: srcCol.descriptionHidden,
    orphanedAt: null,
    defaultTemplateId: sourceDefault ?? null,
    createdBy: ctx.actorUserId,
    createdAt: ctx.at,
    updatedAt: ctx.at,
  });
  const { propIdMap, wireProps, selfRelations } = await copyCollectionProps(s, { ctx, sourceCollectionId: o.sourceCollectionId, targetCollectionId: o.targetCollectionId });
  const { viewIdMap, wireViews } = await copyCollectionViews(s, { ctx, sourceCollectionId: o.sourceCollectionId, targetCollectionId: o.targetCollectionId, propIdMap, templateIdMap });
  await copyCollectionRows(s, { ...o, propIdMap, templateIdMap, selfRelations });

  const collection: Collection = {
    id: o.targetCollectionId,
    workspaceId: s.workspaceId,
    teamId: o.targetPage.teamId,
    title: o.targetPage.title,
    description: srcCol.description,
    descriptionHidden: srcCol.descriptionHidden,
    isInline,
    parentPageId: o.targetPage.parentPageId,
    version: 1,
    createdAt: ctx.at.toISOString(),
    updatedAt: ctx.at.toISOString(),
  };
  return { collection, properties: wireProps, views: wireViews, viewIdMap };
}
