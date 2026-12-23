import type { CollectionId, PageSummary } from "@tn/core/contracts";

/** The database a row page belongs to, or null for any other page. Rows carry `collectionId`; other pages do not. */
export function rowCollectionOf(page: Pick<PageSummary, "parentType" | "collectionId">): CollectionId | null {
  return page.parentType === "collection" ? page.collectionId : null;
}
