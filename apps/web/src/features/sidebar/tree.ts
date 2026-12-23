// Pure tree helpers for the sidebar: normalized pages, the children index, and the optimistic
// position a client mints before the server assigns the real fractional key.
import type { PageEvent, PageId, PageSummary, ParentType, TeamId } from "@tn/core/contracts";

/** Where a dragged page should land: the destination team, parent and sibling it follows. */
export interface MoveTarget {
  teamId: TeamId;
  parentPageId: PageId | null;
  afterId: PageId | null;
}

export type PageCreatedEvent = Extract<PageEvent, { event: "page.created" }>;
export type PageMovedEvent = Extract<PageEvent, { event: "page.moved" }>;
export type PageRestoredEvent = Extract<PageEvent, { event: "page.restored" }>;

/** The tree row the sidebar renders; deliberately narrower than PageSummary (no creator/updatedAt). */
export interface TreePage {
  id: PageId;
  teamId: TeamId;
  parentType: ParentType;
  parentPageId: PageId | null;
  title: string;
  icon: string | null;
  position: string;
  version: number;
}

export type TreePages = Record<PageId, TreePage>;

export interface TreeIndex {
  pages: TreePages;
  children: Record<string, readonly PageId[]>;
}

interface ParentRef {
  parentType: ParentType;
  parentPageId: PageId | null;
  teamId: TeamId;
}

/** `team:<id>` / `page:<id>`; collection rows are not part of the page tree. */
export function parentKey(parent: ParentRef): string | null {
  if (parent.parentType === "team") return `team:${parent.teamId}`;
  if (parent.parentType === "page") {
    return parent.parentPageId === null ? null : `page:${parent.parentPageId}`;
  }
  return null;
}

/** Fractional keys compare as ASCII (COLLATE "C"); ties break by id (SKILL §5). */
export function compareTreePages(a: TreePage, b: TreePage): number {
  if (a.position !== b.position) return a.position < b.position ? -1 : 1;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

export function buildChildren(pages: TreePages): Record<string, readonly PageId[]> {
  const groups: Record<string, TreePage[]> = {};
  for (const page of Object.values(pages)) {
    const key = parentKey(page);
    if (key === null) continue;
    (groups[key] ??= []).push(page);
  }
  const children: Record<string, readonly PageId[]> = {};
  for (const [key, list] of Object.entries(groups)) {
    children[key] = list.sort(compareTreePages).map((page) => page.id);
  }
  return children;
}

export function indexTree(list: readonly TreePage[]): TreeIndex {
  const pages: TreePages = {};
  for (const page of list) pages[page.id] = page;
  return { pages, children: buildChildren(pages) };
}

export function fromSummary(summary: PageSummary): TreePage {
  return {
    id: summary.id,
    teamId: summary.teamId,
    parentType: summary.parentType,
    parentPageId: summary.parentPageId,
    title: summary.title,
    icon: summary.icon,
    position: summary.position,
    version: summary.version,
  };
}

export function fromCreated(event: PageCreatedEvent): TreePage {
  return {
    id: event.pageId,
    teamId: event.teamId,
    parentType: event.parentType,
    parentPageId: event.parentPageId,
    title: event.title,
    icon: event.icon ?? null,
    position: event.position,
    version: event.version,
  };
}

export function withoutPage(pages: TreePages, id: PageId): TreePages {
  if (pages[id] === undefined) return pages;
  const next = { ...pages };
  delete next[id];
  return next;
}

export function patchPage(pages: TreePages, id: PageId, patch: Partial<TreePage>): TreePages {
  const current = pages[id];
  if (current === undefined) return pages;
  return { ...pages, [id]: { ...current, ...patch } };
}

/** Removes every listed id and its known descendants (page.left/trashed/deleted carry the whole subtree). */
export function removeSubtrees(pages: TreePages, ids: readonly PageId[]): TreePages {
  const doomed = new Set<PageId>();
  const children = buildChildren(pages);
  const stack: PageId[] = [...ids];
  while (stack.length > 0) {
    const id = stack.pop();
    if (id === undefined || doomed.has(id) || pages[id] === undefined) continue;
    doomed.add(id);
    for (const child of children[`page:${id}`] ?? []) stack.push(child);
  }
  if (doomed.size === 0) return pages;
  const next = { ...pages };
  for (const id of doomed) delete next[id];
  return next;
}

export function restampTeam(pages: TreePages, ids: readonly PageId[], teamId: TeamId): TreePages {
  let next = pages;
  for (const id of ids) next = patchPage(next, id, { teamId });
  return next;
}

/** The optimistic fractional key: right after `afterId`, or first when it is null. */
export function positionAfter(pages: TreePages, afterId: PageId | null): string {
  if (afterId === null) return "0";
  const after = pages[afterId];
  return after === undefined ? "0" : `${after.position}~`;
}

/** Parent page ids of `id`, nearest first. */
export function ancestorIds(pages: TreePages, id: PageId): PageId[] {
  const out: PageId[] = [];
  let next = pages[id]?.parentPageId ?? null;
  while (next !== null && !out.includes(next)) {
    out.push(next);
    next = pages[next]?.parentPageId ?? null;
  }
  return out;
}

/** The move a drop means: between siblings, or under the target page when dropped on its middle. */
export function targetFor(params: {
  page: TreePage;
  zone: "before" | "after" | "inside";
  siblings: readonly PageId[];
  children: readonly PageId[];
}): MoveTarget {
  const { page, zone, siblings, children } = params;
  if (zone === "inside") {
    return { teamId: page.teamId, parentPageId: page.id, afterId: children.at(-1) ?? null };
  }
  const index = siblings.indexOf(page.id);
  const afterId = zone === "after" ? page.id : index > 0 ? (siblings[index - 1] ?? null) : null;
  return {
    teamId: page.teamId,
    parentPageId: page.parentType === "page" ? page.parentPageId : null,
    afterId,
  };
}

/** Dropping on a team row appends to that team root. */
export function teamRootTarget(teamId: TeamId, siblings: readonly PageId[]): MoveTarget {
  return { teamId, parentPageId: null, afterId: siblings.at(-1) ?? null };
}
