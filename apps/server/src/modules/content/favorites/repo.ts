import { and, asc, eq, inArray, isNull, ne } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { CollectionId, PageId, TeamId, UserId, type FavoriteItem } from "@tn/core/contracts";
import type { WorkspaceId } from "@tn/core/contracts";
import { pages } from "../pages/tables.ts";
import { parseParentType } from "../pages/access.ts";
import { favorites } from "./tables.ts";

export type FavoriteRow = {
  pageId: PageId;
  title: string;
  icon: string | null;
  teamId: TeamId;
  parentType: "team" | "page" | "collection";
  collectionId: CollectionId | null;
  position: string;
  createdAt: Date;
};

const itemColumns = {
  pageId: favorites.pageId,
  title: pages.title,
  icon: pages.icon,
  teamId: pages.teamId,
  parentType: pages.parentType,
  collectionId: pages.collectionId,
  position: favorites.position,
  createdAt: favorites.createdAt,
};

function toFavoriteRow(row: {
  pageId: string;
  title: string;
  icon: string | null;
  teamId: string;
  parentType: string;
  collectionId: string | null;
  position: string;
  createdAt: Date;
}): FavoriteRow {
  return {
    pageId: PageId.parse(row.pageId),
    title: row.title,
    icon: row.icon,
    teamId: TeamId.parse(row.teamId),
    parentType: parseParentType(row.parentType),
    collectionId: row.collectionId === null ? null : CollectionId.parse(row.collectionId),
    position: row.position,
    createdAt: row.createdAt,
  };
}

export function toFavoriteItem(row: FavoriteRow): FavoriteItem {
  return {
    pageId: row.pageId,
    title: row.title,
    icon: row.icon,
    teamId: row.teamId,
    parentType: row.parentType,
    collectionId: row.collectionId,
    position: row.position,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Lists live, readable favorites for `userId` in `workspaceId`, ordered by `(position, pageId)`. */
export async function listFavorites(
  orm: NodePgDatabase,
  q: { workspaceId: WorkspaceId; userId: UserId; teamIds: readonly TeamId[] },
): Promise<FavoriteRow[]> {
  if (q.teamIds.length === 0) return [];
  const rows = await orm
    .select(itemColumns)
    .from(favorites)
    .innerJoin(pages, and(eq(pages.workspaceId, favorites.workspaceId), eq(pages.id, favorites.pageId)))
    .where(
      and(
        eq(favorites.workspaceId, q.workspaceId),
        eq(favorites.userId, q.userId),
        isNull(pages.trashedAt),
        ne(pages.parentType, "template"),
        inArray(pages.teamId, [...q.teamIds]),
      ),
    )
    .orderBy(asc(favorites.position), asc(favorites.pageId));
  return rows.map(toFavoriteRow);
}

/** Reads a single favorite joined with its live page row, or null if missing/trashed. */
export async function getFavorite(
  orm: NodePgDatabase,
  q: { workspaceId: WorkspaceId; userId: UserId; pageId: PageId },
): Promise<FavoriteRow | null> {
  const [row] = await orm
    .select(itemColumns)
    .from(favorites)
    .innerJoin(pages, and(eq(pages.workspaceId, favorites.workspaceId), eq(pages.id, favorites.pageId)))
    .where(
      and(
        eq(favorites.workspaceId, q.workspaceId),
        eq(favorites.userId, q.userId),
        eq(favorites.pageId, q.pageId),
        isNull(pages.trashedAt),
      ),
    )
    .limit(1);
  return row === undefined ? null : toFavoriteRow(row);
}

/** Ordered `(pageId, position)` pairs for all favorites of `(workspaceId, userId)`. */
export async function listFavoritePositions(
  orm: NodePgDatabase,
  q: { workspaceId: WorkspaceId; userId: UserId },
): Promise<Array<{ pageId: PageId; position: string }>> {
  const rows = await orm
    .select({ pageId: favorites.pageId, position: favorites.position })
    .from(favorites)
    .where(and(eq(favorites.workspaceId, q.workspaceId), eq(favorites.userId, q.userId)))
    .orderBy(asc(favorites.position), asc(favorites.pageId));
  return rows.map((r) => ({ pageId: PageId.parse(r.pageId), position: r.position }));
}

/** Inserts a favorite idempotently (`ON CONFLICT DO NOTHING`); returns true if a new row was inserted. */
export async function insertFavorite(
  orm: NodePgDatabase,
  row: { workspaceId: WorkspaceId; userId: UserId; pageId: PageId; position: string; createdAt: Date },
): Promise<boolean> {
  const inserted = await orm
    .insert(favorites)
    .values({
      workspaceId: row.workspaceId,
      userId: row.userId,
      pageId: row.pageId,
      position: row.position,
      createdAt: row.createdAt,
    })
    .onConflictDoNothing()
    .returning({ pageId: favorites.pageId });
  return inserted.length > 0;
}

/** Deletes a favorite row; returns true if a row existed and was removed. */
export async function deleteFavorite(
  orm: NodePgDatabase,
  q: { workspaceId: WorkspaceId; userId: UserId; pageId: PageId },
): Promise<boolean> {
  const deleted = await orm
    .delete(favorites)
    .where(
      and(
        eq(favorites.workspaceId, q.workspaceId),
        eq(favorites.userId, q.userId),
        eq(favorites.pageId, q.pageId),
      ),
    )
    .returning({ pageId: favorites.pageId });
  return deleted.length > 0;
}

/** Updates a favorite's fractional-index position; returns true if the row existed. */
export async function updateFavoritePosition(
  orm: NodePgDatabase,
  q: { workspaceId: WorkspaceId; userId: UserId; pageId: PageId; position: string },
): Promise<boolean> {
  const updated = await orm
    .update(favorites)
    .set({ position: q.position })
    .where(
      and(
        eq(favorites.workspaceId, q.workspaceId),
        eq(favorites.userId, q.userId),
        eq(favorites.pageId, q.pageId),
      ),
    )
    .returning({ pageId: favorites.pageId });
  return updated.length > 0;
}
