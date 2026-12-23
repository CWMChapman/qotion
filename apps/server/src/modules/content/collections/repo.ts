import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import {
  CollectionId,
  PageId,
  PropertyDef,
  PropertyId,
  TeamId,
  UserId,
  ViewConfig,
  ViewId,
  WorkspaceId,
  type Collection,
  type CollectionBundle,
  type CollectionListItem,
  type Property,
  type View,
} from "@tn/core/contracts";
import type { Scoped, ScopedRead } from "../../../db/scoped.ts";
import { pages } from "../pages/tables.ts";
import { defaultTableViewConfig, titlePropertyDef } from "../schema/defaults.ts";
import { loadCollectionSchema, type CollectionSchema } from "../schema/read.ts";
import { collectionProperties, collections, views } from "../schema/tables.ts";

export type Handle = Scoped | ScopedRead;

const ormOf = (h: Handle): NodePgDatabase => ("tx" in h ? h.tx.orm : h.orm);

export type CollectionRow = {
  id: CollectionId;
  workspaceId: WorkspaceId;
  isInline: boolean;
  description: string;
  version: number;
  orphanedAt: Date | null;
  createdBy: UserId;
  createdAt: Date;
  updatedAt: Date;
};

export function toCollectionWire(schema: CollectionSchema): Collection {
  return {
    id: schema.id,
    workspaceId: schema.workspaceId,
    teamId: schema.teamId,
    title: schema.title,
    description: schema.description,
    descriptionHidden: schema.descriptionHidden,
    isInline: schema.isInline,
    parentPageId: schema.parentPageId,
    version: schema.version,
    createdAt: schema.createdAt.toISOString(),
    updatedAt: schema.updatedAt.toISOString(),
  };
}

/** Marks an inline database as claimed by no block yet (see `sweep-orphan-inline`). */
export async function setUnclaimed(s: Scoped, id: CollectionId, orphanedAt: Date): Promise<void> {
  await s.tx.orm.update(collections).set({ orphanedAt }).where(and(eq(collections.workspaceId, s.workspaceId), eq(collections.id, id)));
}

export async function insertCollection(
  s: Scoped,
  input: { id: CollectionId; isInline: boolean; orphanedAt: Date | null; createdBy: UserId; at: Date },
): Promise<CollectionRow> {
  const [inserted] = await s.tx.orm
    .insert(collections)
    .values({
      workspaceId: s.workspaceId,
      id: input.id,
      isInline: input.isInline,
      description: "",
      version: 1,
      orphanedAt: input.orphanedAt,
      sweptAt: null,
      lastConversionAt: null,
      createdBy: input.createdBy,
      createdAt: input.at,
      updatedAt: input.at,
    })
    .returning();
  if (inserted === undefined) throw new Error("insertCollection: no row returned");
  return {
    id: CollectionId.parse(inserted.id),
    workspaceId: WorkspaceId.parse(inserted.workspaceId),
    isInline: inserted.isInline,
    description: inserted.description,
    version: inserted.version,
    orphanedAt: inserted.orphanedAt,
    createdBy: UserId.parse(inserted.createdBy),
    createdAt: inserted.createdAt,
    updatedAt: inserted.updatedAt,
  };
}

export async function insertTitleProperty(
  s: Scoped,
  input: { collectionId: CollectionId; id: PropertyId },
): Promise<Property> {
  const def = titlePropertyDef(input.id);
  await s.tx.orm.insert(collectionProperties).values({
    workspaceId: s.workspaceId,
    id: input.id,
    collectionId: input.collectionId,
    def,
    position: "a0",
    version: 1,
    deletedAt: null,
  });
  return { collectionId: input.collectionId, def, position: "a0", version: 1 };
}

export async function insertDefaultView(
  s: Scoped,
  input: { collectionId: CollectionId; id: ViewId; titleId: PropertyId; createdBy: UserId; at: Date },
): Promise<View> {
  const config = defaultTableViewConfig(input.id, input.titleId);
  await s.tx.orm.insert(views).values({
    workspaceId: s.workspaceId,
    id: input.id,
    collectionId: input.collectionId,
    hostPageId: null,
    config,
    position: "a0",
    version: 1,
    orphanedAt: null,
    createdBy: input.createdBy,
    createdAt: input.at,
    updatedAt: input.at,
  });
  return { collectionId: input.collectionId, hostPageId: null, config, position: "a0", version: 1 };
}

async function listPropertiesWire(h: Handle, collectionId: CollectionId): Promise<Property[]> {
  const rows = await ormOf(h)
    .select({
      collectionId: collectionProperties.collectionId,
      def: collectionProperties.def,
      position: collectionProperties.position,
      version: collectionProperties.version,
    })
    .from(collectionProperties)
    .where(
      and(
        eq(collectionProperties.workspaceId, h.workspaceId),
        eq(collectionProperties.collectionId, collectionId),
        isNull(collectionProperties.deletedAt),
      ),
    )
    .orderBy(asc(collectionProperties.position), asc(collectionProperties.id));

  return rows.map((r) => ({
    collectionId: CollectionId.parse(r.collectionId),
    def: PropertyDef.parse(r.def),
    position: r.position,
    version: r.version,
  }));
}

async function listViewsByHost(
  h: Handle,
  collectionId: CollectionId,
  hostPageId: PageId | null,
): Promise<View[]> {
  const hostFilter = hostPageId === null ? isNull(views.hostPageId) : eq(views.hostPageId, hostPageId);
  const rows = await ormOf(h)
    .select({
      collectionId: views.collectionId,
      hostPageId: views.hostPageId,
      config: views.config,
      position: views.position,
      version: views.version,
    })
    .from(views)
    .where(and(eq(views.workspaceId, h.workspaceId), eq(views.collectionId, collectionId), hostFilter))
    .orderBy(asc(views.position), asc(views.id));

  return rows.map((r) => ({
    collectionId: CollectionId.parse(r.collectionId),
    hostPageId: r.hostPageId === null ? null : PageId.parse(r.hostPageId),
    config: ViewConfig.parse(r.config),
    position: r.position,
    version: r.version,
  }));
}

export async function getBundle(
  h: Handle,
  id: CollectionId,
  opts?: { viewId?: ViewId },
): Promise<{ bundle: CollectionBundle; hostPageId: PageId | null } | null> {
  const schema = await loadCollectionSchema(h, id);
  if (schema === null || schema.trashedAt !== null) return null;

  let hostPageId: PageId | null = null;
  if (opts?.viewId !== undefined) {
    const [target] = await ormOf(h)
      .select({ hostPageId: views.hostPageId })
      .from(views)
      .where(and(eq(views.workspaceId, h.workspaceId), eq(views.collectionId, id), eq(views.id, opts.viewId)))
      .limit(1);
    if (target === undefined) return null;
    hostPageId = target.hostPageId === null ? null : PageId.parse(target.hostPageId);
  }

  const [properties, siblingViews] = await Promise.all([
    listPropertiesWire(h, id),
    listViewsByHost(h, id, hostPageId),
  ]);

  return {
    bundle: { collection: toCollectionWire(schema), properties, views: siblingViews },
    hostPageId,
  };
}

const escapeLike = (value: string): string => value.replace(/[\\%_]/g, "\\$&");

export async function listReadable(
  h: Handle,
  input: { teamIds: readonly TeamId[]; q?: string; limit: number },
): Promise<CollectionListItem[]> {
  if (input.teamIds.length === 0) return [];
  const conditions = [
    eq(collections.workspaceId, h.workspaceId),
    inArray(pages.teamId, [...input.teamIds]),
    isNull(pages.trashedAt),
  ];
  if (input.q !== undefined && input.q.length > 0) {
    const pattern = `%${escapeLike(input.q)}%`;
    conditions.push(sql`${pages.title} ILIKE ${pattern} ESCAPE '\\'`);
  }
  const rows = await ormOf(h)
    .select({
      id: collections.id,
      title: pages.title,
      teamId: pages.teamId,
      isInline: collections.isInline,
    })
    .from(collections)
    .innerJoin(pages, and(eq(pages.workspaceId, collections.workspaceId), eq(pages.id, collections.id)))
    .where(and(...conditions))
    .orderBy(desc(pages.updatedAt), asc(collections.id))
    .limit(input.limit);

  return rows.map((r) => ({
    id: CollectionId.parse(r.id),
    title: r.title,
    teamId: TeamId.parse(r.teamId),
    isInline: r.isInline,
  }));
}

export async function updateDescription(
  s: Scoped,
  input: { id: CollectionId; description?: string; descriptionHidden?: boolean; at: Date },
): Promise<{ version: number; description: string; descriptionHidden: boolean; updatedAt: Date } | null> {
  const [updated] = await s.tx.orm
    .update(collections)
    .set({
      description: input.description,
      descriptionHidden: input.descriptionHidden,
      version: sql`${collections.version} + 1`,
      updatedAt: input.at,
    })
    .where(and(eq(collections.workspaceId, s.workspaceId), eq(collections.id, input.id)))
    .returning({
      version: collections.version,
      description: collections.description,
      descriptionHidden: collections.descriptionHidden,
      updatedAt: collections.updatedAt,
    });
  return updated ?? null;
}
