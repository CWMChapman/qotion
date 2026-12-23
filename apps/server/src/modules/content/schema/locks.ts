import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import { RowId, type CollectionId, type PageId } from "@tn/core/contracts";
import type { Scoped } from "../../../db/scoped.ts";
import { pages } from "../pages/tables.ts";
import { collections } from "./tables.ts";

// Lock order: DB page row -> collections row -> rows ORDER BY id.

export async function lockDbPage(s: Scoped, id: CollectionId | PageId, mode: "share" | "update"): Promise<boolean> {
  const rows = await s.tx.orm
    .select({ id: pages.id })
    .from(pages)
    .where(and(eq(pages.workspaceId, s.workspaceId), eq(pages.id, id)))
    .limit(1)
    .for(mode);
  return rows.length > 0;
}

export async function lockCollection(s: Scoped, id: CollectionId, mode: "share" | "update"): Promise<boolean> {
  const rows = await s.tx.orm
    .select({ id: collections.id })
    .from(collections)
    .where(and(eq(collections.workspaceId, s.workspaceId), eq(collections.id, id)))
    .limit(1)
    .for(mode);
  return rows.length > 0;
}

export async function lockRowsById(s: Scoped, ids: readonly RowId[]): Promise<RowId[]> {
  if (ids.length === 0) return [];
  const rows = await s.tx.orm
    .select({ id: pages.id })
    .from(pages)
    .where(and(eq(pages.workspaceId, s.workspaceId), isNotNull(pages.collectionId), inArray(pages.id, [...ids])))
    .orderBy(asc(pages.id))
    .for("update");
  return rows.map((r) => RowId.parse(r.id));
}
