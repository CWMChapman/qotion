import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { CollectionId, PageId, type TeamId } from "@tn/core/contracts";
import type { ScopedRead } from "../../../db/scoped.ts";
import { collections, pages } from "../pages/tables.ts";

export type ExportPage = { id: PageId; title: string; parentPageId: PageId | null; collectionId: CollectionId | null; isDatabase: boolean };

/** Every page, database and database row outside Trash in `teamIds`, in sidebar order. Templates are left out. */
export async function listExportPages(read: ScopedRead, teamIds: readonly TeamId[], limit: number): Promise<ExportPage[]> {
  if (teamIds.length === 0) return [];
  const rows = await read.orm
    .select({ id: pages.id, title: pages.title, parentPageId: pages.parentPageId, collectionId: pages.collectionId, databaseId: collections.id })
    .from(pages)
    .leftJoin(collections, and(eq(collections.workspaceId, pages.workspaceId), eq(collections.id, pages.id)))
    .where(
      and(
        eq(pages.workspaceId, read.workspaceId),
        inArray(pages.teamId, [...teamIds]),
        inArray(pages.parentType, ["team", "page", "collection"]),
        isNull(pages.trashedAt),
      ),
    )
    .orderBy(asc(pages.position), asc(pages.id))
    .limit(limit);
  return rows.map((row) => ({
    id: PageId.parse(row.id),
    title: row.title,
    parentPageId: row.parentPageId === null ? null : PageId.parse(row.parentPageId),
    collectionId: row.collectionId === null ? null : CollectionId.parse(row.collectionId),
    isDatabase: row.databaseId !== null,
  }));
}
