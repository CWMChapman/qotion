import { and, asc, eq, isNull } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { z } from "zod";
import {
  CollectionId,
  PageId,
  PropertyId,
  PropertyValue,
  RowId,
  TeamId,
  UserId,
  WorkspaceId,
  isComputedPropertyType,
  parsePropertyDef,
  parsePageCover,
  parseRowPreview,
  type PropertyDefParsed,
  type Row,
} from "@tn/core/contracts";
import { richTextFromPlain, schemaOf, textFromValue, type QueryRow, type Schema } from "@tn/core/domain";
import type { Scoped, ScopedRead } from "../../../db/scoped.ts";
import { pages } from "../pages/tables.ts";
import { collectionProperties, collections } from "./tables.ts";

export type Handle = Scoped | ScopedRead;

const ormOf = (h: Handle): NodePgDatabase => ("tx" in h ? h.tx.orm : h.orm);
const DbParentType = z.enum(["team", "page"]);

export type CollectionSchema = {
  id: CollectionId;
  workspaceId: WorkspaceId;
  teamId: TeamId;
  title: string;
  parentType: "team" | "page";
  parentPageId: PageId | null;
  isInline: boolean;
  description: string;
  descriptionHidden: boolean;
  version: number;
  trashedAt: Date | null;
  orphanedAt: Date | null;
  sweptAt: Date | null;
  lastConversionAt: Date | null;
  createdBy: UserId;
  createdAt: Date;
  updatedAt: Date;
  properties: PropertyDefParsed[];
  titlePropertyId: PropertyId | null;
};

async function loadLiveProperties(h: Handle, collectionId: CollectionId): Promise<PropertyDefParsed[]> {
  const propRows = await ormOf(h)
    .select({ def: collectionProperties.def })
    .from(collectionProperties)
    .where(
      and(
        eq(collectionProperties.workspaceId, h.workspaceId),
        eq(collectionProperties.collectionId, collectionId),
        isNull(collectionProperties.deletedAt),
      ),
    )
    .orderBy(asc(collectionProperties.position), asc(collectionProperties.id));
  return propRows.map((r) => parsePropertyDef(r.def));
}

/** Loads a collection joined with its DB page plus its live properties ordered by (position, id). */
export async function loadCollectionSchema(
  h: Handle,
  id: CollectionId,
  opts?: { lock?: "share" | "update" },
): Promise<CollectionSchema | null> {
  const base = ormOf(h)
    .select({
      id: collections.id,
      workspaceId: collections.workspaceId,
      isInline: collections.isInline,
      description: collections.description,
      descriptionHidden: collections.descriptionHidden,
      version: collections.version,
      orphanedAt: collections.orphanedAt,
      sweptAt: collections.sweptAt,
      lastConversionAt: collections.lastConversionAt,
      createdBy: collections.createdBy,
      createdAt: collections.createdAt,
      updatedAt: collections.updatedAt,
      teamId: pages.teamId,
      title: pages.title,
      parentType: pages.parentType,
      parentPageId: pages.parentPageId,
      trashedAt: pages.trashedAt,
    })
    .from(collections)
    .innerJoin(pages, and(eq(pages.workspaceId, collections.workspaceId), eq(pages.id, collections.id)))
    .where(and(eq(collections.workspaceId, h.workspaceId), eq(collections.id, id)))
    .limit(1);

  const [head] = opts?.lock !== undefined ? await base.for(opts.lock) : await base;
  if (head === undefined) return null;

  const properties = await loadLiveProperties(h, id);
  const titleProp = properties.find((p) => p.type === "title");
  return {
    id: CollectionId.parse(head.id),
    workspaceId: WorkspaceId.parse(head.workspaceId),
    teamId: TeamId.parse(head.teamId),
    title: head.title,
    parentType: DbParentType.parse(head.parentType),
    parentPageId: head.parentPageId === null ? null : PageId.parse(head.parentPageId),
    isInline: head.isInline,
    description: head.description,
    descriptionHidden: head.descriptionHidden,
    version: head.version,
    trashedAt: head.trashedAt,
    orphanedAt: head.orphanedAt,
    sweptAt: head.sweptAt,
    lastConversionAt: head.lastConversionAt,
    createdBy: UserId.parse(head.createdBy),
    createdAt: head.createdAt,
    updatedAt: head.updatedAt,
    properties,
    titlePropertyId: titleProp === undefined ? null : titleProp.id,
  };
}

export function toQuerySchema(schema: Pick<CollectionSchema, "properties">): Schema {
  return schemaOf(schema.properties);
}

export type RawRowPage = {
  id: string;
  collectionId: string | null;
  title: string;
  properties: unknown;
  position: string;
  version: number;
  createdAt: Date;
  createdBy: string;
  updatedAt: Date;
  updatedBy: string;
  /** Newest property or body edit; absent falls back to `updatedAt`/`updatedBy`. */
  lastEditedAt?: Date | null;
  lastEditedBy?: string | null;
  /** Stored `page_docs.preview`; an absent or unreadable value gives no preview. */
  preview?: unknown;
  /** Stored `pages.cover`; an absent or unreadable value gives no cover. */
  cover?: unknown;
  /** Stored `pages.icon`. */
  icon?: string | null;
};

/** A system job (e.g. restoring a swept inline database) stamps "system", which is no user: its creator stands in. */
const editor = (pageRow: RawRowPage, id: string): UserId => UserId.parse(id === "system" ? pageRow.createdBy : id);

function derivedFields(pageRow: RawRowPage): Pick<Row, "lastEditedAt" | "lastEditedBy" | "preview" | "cover" | "icon"> {
  const preview = parseRowPreview(pageRow.preview);
  const cover = parsePageCover(pageRow.cover);
  return {
    lastEditedAt: (pageRow.lastEditedAt ?? pageRow.updatedAt).toISOString(),
    lastEditedBy: editor(pageRow, pageRow.lastEditedBy ?? pageRow.updatedBy),
    ...(preview === null ? {} : { preview }),
    ...(cover === null ? {} : { cover }),
    ...(pageRow.icon == null || pageRow.icon === "" ? {} : { icon: pageRow.icon }),
  };
}

/**
 * Converts a stored `pages` row into the wire `Row` shape: drops keys of computed properties and repairs title
 * drift if `pages.title` was renamed via the pages endpoint.
 */
export function toRow(
  pageRow: RawRowPage,
  schema: Pick<CollectionSchema, "id" | "properties" | "titlePropertyId">,
): Row {
  const computedIds = new Set(schema.properties.filter((p) => isComputedPropertyType(p.type)).map((p) => p.id));
  const props: Record<PropertyId, PropertyValue> = {};
  if (typeof pageRow.properties === "object" && pageRow.properties !== null && !Array.isArray(pageRow.properties)) {
    for (const [key, val] of Object.entries(pageRow.properties)) {
      const propId = PropertyId.safeParse(key);
      if (!propId.success || computedIds.has(propId.data)) continue;
      const parsed = PropertyValue.safeParse(val);
      if (parsed.success) props[propId.data] = parsed.data;
    }
  }
  if (schema.titlePropertyId !== null) {
    const current = props[schema.titlePropertyId];
    if (current === undefined || textFromValue(current) !== pageRow.title) {
      props[schema.titlePropertyId] = richTextFromPlain(pageRow.title);
    }
  }
  return {
    id: RowId.parse(pageRow.id),
    collectionId: CollectionId.parse(pageRow.collectionId ?? schema.id),
    title: pageRow.title,
    props,
    position: pageRow.position,
    version: pageRow.version,
    createdAt: pageRow.createdAt.toISOString(),
    createdBy: UserId.parse(pageRow.createdBy),
    updatedAt: pageRow.updatedAt.toISOString(),
    updatedBy: editor(pageRow, pageRow.updatedBy),
    ...derivedFields(pageRow),
  };
}

export function toQueryRow(row: Row): QueryRow {
  return {
    id: row.id,
    createdTime: row.createdAt,
    createdBy: row.createdBy,
    lastEditedTime: row.lastEditedAt ?? row.updatedAt,
    lastEditedBy: row.lastEditedBy ?? row.updatedBy,
    props: row.props,
  };
}
