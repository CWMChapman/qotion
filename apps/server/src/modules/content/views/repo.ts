import { and, asc, count, eq, isNull, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import {
  CollectionId,
  PageId,
  UserId,
  View,
  ViewConfig,
  ViewId,
  WorkspaceId,
  parseViewConfig,
  serializeViewConfig,
} from "@tn/core/contracts";
import type { Scoped, ScopedRead } from "../../../db/scoped.ts";
import { views } from "../schema/tables.ts";

export type Handle = Scoped | ScopedRead;

const ormOf = (h: Handle): NodePgDatabase => ("tx" in h ? h.tx.orm : h.orm);

export type ViewRow = {
  id: ViewId;
  workspaceId: WorkspaceId;
  collectionId: CollectionId;
  hostPageId: PageId | null;
  config: ViewConfig;
  position: string;
  version: number;
  orphanedAt: Date | null;
  createdBy: UserId;
  createdAt: Date;
  updatedAt: Date;
};

export type SiblingView = {
  id: ViewId;
  position: string;
};

function toViewRow(row: typeof views.$inferSelect): ViewRow {
  const parsed = parseViewConfig(row.config);
  const serialized = serializeViewConfig(parsed);
  return {
    id: ViewId.parse(row.id),
    workspaceId: WorkspaceId.parse(row.workspaceId),
    collectionId: CollectionId.parse(row.collectionId),
    hostPageId: row.hostPageId === null ? null : PageId.parse(row.hostPageId),
    config: ViewConfig.parse(serialized),
    position: row.position,
    version: row.version,
    orphanedAt: row.orphanedAt,
    createdBy: UserId.parse(row.createdBy),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function toView(row: ViewRow): View {
  return {
    collectionId: row.collectionId,
    hostPageId: row.hostPageId,
    config: row.config,
    position: row.position,
    version: row.version,
  };
}

function hostFilter(hostPageId: PageId | null) {
  return hostPageId === null ? isNull(views.hostPageId) : eq(views.hostPageId, hostPageId);
}

export async function getView(
  h: Handle,
  id: ViewId,
  opts?: { lock?: "share" | "update" },
): Promise<ViewRow | null> {
  const base = ormOf(h)
    .select()
    .from(views)
    .where(and(eq(views.workspaceId, h.workspaceId), eq(views.id, id)))
    .limit(1);
  const [row] = opts?.lock !== undefined ? await base.for(opts.lock) : await base;
  return row === undefined ? null : toViewRow(row);
}

export async function listSiblings(
  h: Handle,
  collectionId: CollectionId,
  hostPageId: PageId | null,
): Promise<SiblingView[]> {
  const rows = await ormOf(h)
    .select({ id: views.id, position: views.position })
    .from(views)
    .where(and(eq(views.workspaceId, h.workspaceId), eq(views.collectionId, collectionId), hostFilter(hostPageId)))
    .orderBy(asc(views.position), asc(views.id));
  return rows.map((r) => ({ id: ViewId.parse(r.id), position: r.position }));
}

export async function countSiblings(
  h: Handle,
  collectionId: CollectionId,
  hostPageId: PageId | null,
): Promise<number> {
  const [row] = await ormOf(h)
    .select({ total: count() })
    .from(views)
    .where(and(eq(views.workspaceId, h.workspaceId), eq(views.collectionId, collectionId), hostFilter(hostPageId)));
  return Number(row?.total ?? 0);
}

export async function insertView(
  s: Scoped,
  input: {
    id: ViewId;
    collectionId: CollectionId;
    hostPageId: PageId | null;
    config: ViewConfig;
    position: string;
    createdBy: UserId;
    at: Date;
  },
): Promise<ViewRow> {
  const [row] = await s.tx.orm
    .insert(views)
    .values({
      workspaceId: s.workspaceId,
      id: input.id,
      collectionId: input.collectionId,
      hostPageId: input.hostPageId,
      config: input.config,
      position: input.position,
      version: 1,
      createdBy: input.createdBy,
      createdAt: input.at,
      updatedAt: input.at,
    })
    .returning();
  if (row === undefined) throw new Error("insertView: expected row");
  return toViewRow(row);
}

export async function updateView(
  s: Scoped,
  input: { id: ViewId; config: ViewConfig; ifMatch: number; at: Date },
): Promise<ViewRow | "stale" | "missing"> {
  const [row] = await s.tx.orm
    .update(views)
    .set({
      config: input.config,
      version: sql`${views.version} + 1`,
      updatedAt: input.at,
    })
    .where(and(eq(views.workspaceId, s.workspaceId), eq(views.id, input.id), eq(views.version, input.ifMatch)))
    .returning();
  if (row !== undefined) return toViewRow(row);
  const existing = await getView(s, input.id);
  return existing === null ? "missing" : "stale";
}

export async function moveView(
  s: Scoped,
  input: { id: ViewId; position: string; at: Date },
): Promise<ViewRow | null> {
  const [row] = await s.tx.orm
    .update(views)
    .set({
      position: input.position,
      version: sql`${views.version} + 1`,
      updatedAt: input.at,
    })
    .where(and(eq(views.workspaceId, s.workspaceId), eq(views.id, input.id)))
    .returning();
  return row === undefined ? null : toViewRow(row);
}

export async function deleteView(s: Scoped, id: ViewId): Promise<ViewRow | null> {
  const [row] = await s.tx.orm
    .delete(views)
    .where(and(eq(views.workspaceId, s.workspaceId), eq(views.id, id)))
    .returning();
  return row === undefined ? null : toViewRow(row);
}
