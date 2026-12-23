import { eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { CollectionId, PageId, ViewId, WorkspaceId } from "@tn/core/contracts";
import { collections, pages } from "../pages/tables.ts";
import { views } from "../schema/tables.ts";

/** Same shape as the MCP port `Located`; the module does not import the inbound adapter. */
export type Located =
  | { kind: "page"; workspaceId: WorkspaceId; pageId: PageId; collectionId: CollectionId | null }
  | { kind: "database"; workspaceId: WorkspaceId; collectionId: CollectionId; pageId: PageId }
  | { kind: "view"; workspaceId: WorkspaceId; viewId: ViewId; collectionId: CollectionId };

/**
 * Finds which workspace and kind of object an id names. This is the one deliberate unscoped read
 *: it returns ids and `workspaceId` only; every later step checks membership and grants.
 * Trashed pages are still located; the services decide what a caller may do with them.
 */
export async function locate(db: NodePgDatabase, id: string): Promise<Located | null> {
  const parsed = PageId.safeParse(id);
  if (!parsed.success) return null;
  const key = parsed.data;

  const [database] = await db
    .select({ workspaceId: collections.workspaceId, id: collections.id })
    .from(collections)
    .where(eq(collections.id, key))
    .limit(1);
  if (database !== undefined) {
    return {
      kind: "database",
      workspaceId: WorkspaceId.parse(database.workspaceId),
      collectionId: CollectionId.parse(database.id),
      pageId: PageId.parse(database.id),
    };
  }

  const [page] = await db
    .select({ workspaceId: pages.workspaceId, id: pages.id, parentType: pages.parentType, collectionId: pages.collectionId })
    .from(pages)
    .where(eq(pages.id, key))
    .limit(1);
  if (page !== undefined) {
    // A database template reads as a row page (`parentType` is reported as `collection`).
    const isRow = (page.parentType === "collection" || page.parentType === "template") && page.collectionId !== null;
    return {
      kind: "page",
      workspaceId: WorkspaceId.parse(page.workspaceId),
      pageId: PageId.parse(page.id),
      collectionId: isRow ? CollectionId.parse(page.collectionId) : null,
    };
  }

  const [view] = await db
    .select({ workspaceId: views.workspaceId, id: views.id, collectionId: views.collectionId })
    .from(views)
    .where(eq(views.id, ViewId.parse(key)))
    .limit(1);
  if (view !== undefined) {
    return {
      kind: "view",
      workspaceId: WorkspaceId.parse(view.workspaceId),
      viewId: ViewId.parse(view.id),
      collectionId: CollectionId.parse(view.collectionId),
    };
  }
  return null;
}
