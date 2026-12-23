import { randomUUID } from "node:crypto";
import { and, asc, eq, isNull } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as Y from "yjs";
import {
  CollectionId,
  PageId,
  PropertyDef,
  PropertyId,
  RowId,
  TeamId,
  UserId,
  ViewId,
  type ViewType,
} from "@tn/core/contracts";
import { keysBetween, textFromValue } from "@tn/core/domain";
import type { Scoped, ScopedRead } from "../../src/db/scoped.ts";
import { pageDocs } from "../../src/modules/content/docs/tables.ts";
import { pages } from "../../src/modules/content/pages/tables.ts";
import { defaultPropertyConfig, defaultTableViewConfig, defaultViewConfig, titlePropertyDef } from "../../src/modules/content/schema/defaults.ts";
import { loadCollectionSchema } from "../../src/modules/content/schema/read.ts";
import { collectionProperties, collections, views } from "../../src/modules/content/schema/tables.ts";
import { FIXED_NOW } from "./clock.ts";

export type SeedHandle = Scoped | ScopedRead;
const ormOf = (h: SeedHandle): NodePgDatabase => ("tx" in h ? h.tx.orm : h.orm);

export type SeedCollectionInput = {
  teamId: TeamId;
  parentPageId?: PageId;
  inline?: boolean;
  title?: string;
  description?: string;
  properties?: Array<Partial<PropertyDef>>;
  createdBy: UserId;
};

export type SeedCollectionResult = {
  collection: CollectionId;
  titleId: PropertyId;
  viewId: ViewId;
  propertyIds: PropertyId[];
};

function buildPropertyDef(partial: Partial<PropertyDef>, id: PropertyId, index: number): PropertyDef {
  const type = partial.type ?? "text";
  const raw = {
    v: 1,
    id,
    name: partial.name ?? `Prop ${index}`,
    type,
    config: partial.config ?? defaultPropertyConfig(type, randomUUID),
  };
  return PropertyDef.parse(raw);
}

function buildCollectionDefs(extras: Array<Partial<PropertyDef>>): PropertyDef[] {
  const defs: PropertyDef[] = [];
  if (!extras.some((p) => p.type === "title")) {
    defs.push(titlePropertyDef(PropertyId.parse(randomUUID())));
  }
  for (let i = 0; i < extras.length; i++) {
    const partial = extras[i];
    if (partial === undefined) continue;
    defs.push(buildPropertyDef(partial, partial.id ?? PropertyId.parse(randomUUID()), i + 1));
  }
  return defs;
}

/** Test-only: inserts a DB page, `collections` row, properties, and default table view directly. */
export async function seedCollection(
  s: SeedHandle,
  input: SeedCollectionInput,
): Promise<SeedCollectionResult> {
  const orm = ormOf(s);
  const collectionId = CollectionId.parse(randomUUID());
  const pageId = PageId.parse(collectionId);

  await orm.insert(pages).values({
    id: pageId,
    workspaceId: s.workspaceId,
    teamId: input.teamId,
    parentType: input.parentPageId === undefined ? "team" : "page",
    parentPageId: input.parentPageId ?? null,
    title: input.title ?? "Database",
    position: "a0",
    createdBy: input.createdBy,
    updatedBy: input.createdBy,
    createdAt: FIXED_NOW,
    updatedAt: FIXED_NOW,
  });
  await orm.insert(pageDocs).values({
    pageId,
    workspaceId: s.workspaceId,
    ydoc: Buffer.from(Y.encodeStateAsUpdate(new Y.Doc())),
    updatedAt: FIXED_NOW,
  });
  await orm.insert(collections).values({
    workspaceId: s.workspaceId,
    id: collectionId,
    isInline: input.inline ?? false,
    description: input.description ?? "",
    createdBy: input.createdBy,
    createdAt: FIXED_NOW,
    updatedAt: FIXED_NOW,
  });

  const defs = buildCollectionDefs(input.properties ?? []);
  const positions = keysBetween(null, null, defs.length);
  for (let i = 0; i < defs.length; i++) {
    const def = defs[i];
    const pos = positions[i];
    if (def === undefined || pos === undefined) continue;
    await orm.insert(collectionProperties).values({
      workspaceId: s.workspaceId,
      id: def.id,
      collectionId,
      def,
      position: pos,
    });
  }

  const titleDef = defs.find((d) => d.type === "title");
  if (titleDef === undefined) throw new Error("seedCollection: missing title property");

  const viewId = ViewId.parse(randomUUID());
  await orm.insert(views).values({
    workspaceId: s.workspaceId,
    id: viewId,
    collectionId,
    hostPageId: null,
    config: defaultTableViewConfig(viewId, titleDef.id),
    position: "a0",
    createdBy: input.createdBy,
    createdAt: FIXED_NOW,
    updatedAt: FIXED_NOW,
  });

  return {
    collection: collectionId,
    titleId: titleDef.id,
    viewId,
    propertyIds: defs.map((d) => d.id),
  };
}

/** Test-only: inserts `n` rows or one row per `props` object into a seeded collection. */
export async function seedRows(
  s: SeedHandle,
  collectionId: CollectionId,
  countOrProps: number | Array<Record<string, unknown>>,
): Promise<RowId[]> {
  const orm = ormOf(s);
  const schema = await loadCollectionSchema(s, collectionId);
  if (schema === null) throw new Error(`seedRows: collection ${collectionId} not found`);

  const list: Array<Record<string, unknown>> =
    typeof countOrProps === "number"
      ? Array.from({ length: countOrProps }, () => ({}))
      : countOrProps;
  if (list.length === 0) return [];

  const existing = await orm
    .select({ position: pages.position })
    .from(pages)
    .where(and(eq(pages.workspaceId, s.workspaceId), eq(pages.collectionId, collectionId), isNull(pages.trashedAt)))
    .orderBy(asc(pages.position));
  const lastPos = existing.at(-1)?.position ?? null;
  const positions = keysBetween(lastPos, null, list.length);
  const rowIds: RowId[] = [];
  const emptyDoc = Buffer.from(Y.encodeStateAsUpdate(new Y.Doc()));

  for (let i = 0; i < list.length; i++) {
    const props = list[i] ?? {};
    const pos = positions[i];
    if (pos === undefined) continue;
    const rowId = RowId.parse(randomUUID());
    const titleVal = schema.titlePropertyId === null ? undefined : props[schema.titlePropertyId];
    const title = titleVal === undefined ? `Row ${i + 1}` : textFromValue(titleVal);
    await orm.insert(pages).values({
      id: rowId,
      workspaceId: s.workspaceId,
      teamId: schema.teamId,
      parentType: "collection",
      parentPageId: null,
      collectionId,
      title,
      properties: props,
      position: pos,
      createdBy: schema.createdBy,
      updatedBy: schema.createdBy,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    await orm.insert(pageDocs).values({
      pageId: PageId.parse(rowId),
      workspaceId: s.workspaceId,
      ydoc: emptyDoc,
      updatedAt: FIXED_NOW,
    });
    rowIds.push(rowId);
  }
  return rowIds;
}

/** Test-only: inserts a linked view hosted on `hostPageId`. */
export async function seedLinkedView(
  s: SeedHandle,
  input: { collectionId: CollectionId; hostPageId: PageId; name?: string; type?: ViewType; createdBy?: UserId },
): Promise<ViewId> {
  const orm = ormOf(s);
  const schema = await loadCollectionSchema(s, input.collectionId);
  if (schema === null) throw new Error(`seedLinkedView: collection ${input.collectionId} not found`);

  const viewId = ViewId.parse(randomUUID());
  const config = defaultViewConfig({
    id: viewId,
    name: input.name ?? "Linked View",
    type: input.type ?? "table",
    properties: schema.properties,
  });
  await orm.insert(views).values({
    workspaceId: s.workspaceId,
    id: viewId,
    collectionId: input.collectionId,
    hostPageId: input.hostPageId,
    config,
    position: "a0",
    createdBy: input.createdBy ?? schema.createdBy,
    createdAt: FIXED_NOW,
    updatedAt: FIXED_NOW,
  });
  return viewId;
}
