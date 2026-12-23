// The "Move to…" list: each team followed by its pages in tree order.
import type { PageId, PageSummary, PageTree, SearchHit, TeamRef } from "@tn/core/contracts";
import type { MoveTarget } from "./actions.ts";

export type MoveEntry =
  | { kind: "team"; team: TeamRef }
  | { kind: "page"; page: PageSummary; title: string; depth: number; path: string }
  /** A database row page: the tree leaves rows out, so these come from a search ("blocks" mode only). */
  | { kind: "row"; id: PageId; teamId: TeamRef["id"]; title: string; path: string };

interface Filter {
  movingId: PageId;
  databaseIds: Readonly<Record<string, true>>;
  query: string;
  /** The pages the live tree still has (null while it is not loaded): others were trashed since the fetch. */
  live?: Readonly<Record<string, unknown>> | null;
  /** "blocks": `movingId` is the page the blocks are on. Only other pages are targets, its subpages included. */
  mode?: "page" | "blocks";
}

const titleOf = (page: PageSummary): string => (page.title === "" ? "Untitled" : page.title);

function byPosition(a: PageSummary, b: PageSummary): number {
  if (a.position !== b.position) return a.position < b.position ? -1 : 1;
  return a.id < b.id ? -1 : 1;
}

/** The moving page's subtree, databases, rows and trashed pages are never targets (blocks mode: see `mode`). */
export function moveEntries(tree: PageTree, { movingId, databaseIds, query, live = null, mode = "page" }: Filter): MoveEntry[] {
  const q = query.trim().toLowerCase();
  const matches = (name: string): boolean => q === "" || name.toLowerCase().includes(q);
  const pages = tree.pages.filter(
    (p) => p.parentType !== "collection" && p.trashedAt === null && (live === null || live[p.id] !== undefined),
  );
  const ids = new Set(pages.map((p) => p.id));
  const children = new Map<PageId, PageSummary[]>();
  for (const page of pages) {
    if (page.parentPageId === null) continue;
    const siblings = children.get(page.parentPageId);
    if (siblings === undefined) children.set(page.parentPageId, [page]);
    else siblings.push(page);
  }
  const entries: MoveEntry[] = [];

  const walk = (siblings: readonly PageSummary[], depth: number, trail: readonly string[]): void => {
    for (const page of [...siblings].sort(byPosition)) {
      if (databaseIds[page.id] === true || (mode === "page" && page.id === movingId)) continue;
      const title = titleOf(page);
      if (page.id !== movingId && matches(title)) entries.push({ kind: "page", page, title, depth, path: trail.join(" / ") });
      walk(children.get(page.id) ?? [], depth + 1, [...trail, title]);
    }
  };

  for (const team of tree.teams) {
    if (mode === "page" && matches(team.name)) entries.push({ kind: "team", team });
    const roots = pages.filter((p) => p.teamId === team.id && (p.parentPageId === null || !ids.has(p.parentPageId)));
    walk(roots, 1, [team.name]);
  }
  return entries;
}

/** The rows among a title search's hits, other than the page the blocks are on. */
export function rowEntries(hits: readonly SearchHit[], movingId: PageId): MoveEntry[] {
  return hits
    .filter((hit) => hit.kind === "row" && hit.pageId !== movingId)
    .map((hit) => ({ kind: "row", id: hit.pageId, teamId: hit.teamId, title: hit.title === "" ? "Untitled" : hit.title, path: hit.parentTitle ?? "" }));
}

/** `target` placed after the last live child it already has, and the name of where that is. */
export function appendTarget(tree: PageTree, target: MoveTarget, movingId: PageId): { target: MoveTarget; name: string } {
  const siblings = tree.pages
    .filter((p) => p.teamId === target.teamId && p.parentPageId === target.parentPageId)
    .filter((p) => p.id !== movingId && p.parentType !== "collection" && p.trashedAt === null)
    .sort(byPosition);
  const parent = tree.pages.find((p) => p.id === target.parentPageId);
  const team = tree.teams.find((t) => t.id === target.teamId);
  const name = target.parentPageId === null ? (team?.name ?? "teamspace") : parent === undefined ? "Untitled" : titleOf(parent);
  return { target: { ...target, afterId: siblings.at(-1)?.id ?? null }, name };
}
