import type { CollectionId, PageId, TeamId, ViewId } from "@tn/core/contracts";
import type { EmbedPointer } from "./pointers.ts";

export type EmbedClassification = "owned" | "reference" | "skip";

export type HostPageFacts = {
  id: PageId;
  teamId: TeamId;
};

export type PointerFacts = {
  viewId: ViewId;
  viewCollectionId: CollectionId;
  hostPageId: PageId | null;
  isInline: boolean;
  dbPageParentPageId: PageId | null;
  dbPageTeamId: TeamId;
  dbPageTeamVisibility: "open" | "closed" | "private";
};

/**
 * Host-scoped classification for a `databaseView` block pointer:
 * - `owned`: inline DB own view whose DB page `parent_page_id = hostPage.id`, or linked view with `host_page_id = hostPage.id`.
 * - `reference`: full-page DB own view whose DB page team = `hostPage.teamId` or is an `open` team.
 * - `skip`: anything else (foreign, wrong collection, another page's inline DB or linked view, non-open other-team DB).
 */
export function classify(
  pointer: EmbedPointer,
  facts: PointerFacts | null | undefined,
  hostPage: HostPageFacts,
): EmbedClassification {
  if (!facts || facts.viewCollectionId !== pointer.collectionId) {
    return "skip";
  }

  if (facts.hostPageId !== null) {
    return facts.hostPageId === hostPage.id ? "owned" : "skip";
  }

  if (facts.isInline) {
    return facts.dbPageParentPageId === hostPage.id ? "owned" : "skip";
  }

  if (facts.dbPageTeamId === hostPage.teamId || facts.dbPageTeamVisibility === "open") {
    return "reference";
  }

  return "skip";
}
