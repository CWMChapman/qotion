import type { PageId, TeamRef } from "@tn/core/contracts";

/** The part of the sidebar's page index that result rows read. */
export interface PageIndex {
  pages: Readonly<Record<string, IndexedPage | undefined>>;
  teams: readonly TeamRef[];
  databaseIds?: Readonly<Record<string, true | undefined>> | null;
}

interface IndexedPage {
  teamId: string;
  parentType: string;
  parentPageId: PageId | null;
  title: string;
  icon: string | null;
}

export interface PageFacts {
  /** The live title; null when the index does not hold the page. */
  title: string | null;
  /** "Teamspace / Parent"; null when the index does not hold the page. */
  path: string | null;
  icon: string | null;
  isDatabase: boolean;
}

const MAX_DEPTH = 20;

function pathOf(index: PageIndex, page: IndexedPage): string | null {
  const parts: string[] = [];
  let current = page;
  while (current.parentType === "page" && current.parentPageId !== null && parts.length < MAX_DEPTH) {
    const parent = index.pages[current.parentPageId];
    if (parent === undefined) return null;
    parts.unshift(parent.title.trim() === "" ? "Untitled" : parent.title);
    current = parent;
  }
  const team = index.teams.find((t) => t.id === current.teamId);
  if (team !== undefined) parts.unshift(team.kind === "personal" ? "Private" : team.name);
  return parts.length === 0 ? null : parts.join(" / ");
}

/** What the loaded sidebar index knows about a page: live title, location, icon and database-ness. */
export function pageFacts(index: PageIndex, pageId: string): PageFacts {
  const page = index.pages[pageId];
  const isDatabase = index.databaseIds?.[pageId] === true;
  if (page === undefined) return { title: null, path: null, icon: null, isDatabase };
  return { title: page.title, path: pathOf(index, page), icon: page.icon, isDatabase };
}
