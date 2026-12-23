// Per-user, per-workspace sidebar memory (ADR-0008) in localStorage (SKILL §5: `tn:v1:` keys, parse failure discards):
// the rows the user opened and the database pages with their views.
import { z } from "zod";
import { PageId, TeamId, ViewId } from "@tn/core/contracts";
import type { SidebarContext, SidebarViewRef } from "./types.ts";

const ViewRef = z.object({
  id: ViewId,
  name: z.string(),
  type: z.enum(["table", "board", "calendar", "list", "unknown"]).catch("unknown"),
  position: z.string(),
});
const CollectionEntry = z.object({ id: PageId, type: z.literal("collection"), views: z.array(ViewRef) });
const Expanded = z.array(PageId);
const Collections = z.array(CollectionEntry);
const Sections = z.array(TeamId);

export interface CachedCollections {
  databaseIds: Record<PageId, true>;
  viewsByPage: Record<PageId, readonly SidebarViewRef[]>;
}

export type CacheScope = Pick<SidebarContext, "userId" | "workspaceId">;

const expandedKey = (s: CacheScope): string => `tn:v1:sidebar-expanded:${s.userId}:${s.workspaceId}`;
const collectionsKey = (s: CacheScope): string => `tn:v1:sidebar-collections:${s.userId}:${s.workspaceId}`;

const sectionsKey = (s: CacheScope): string => `tn:v1:sidebar-sections:${s.userId}:${s.workspaceId}`;

function read<T>(key: string, schema: z.ZodType<T>): T | null {
  try {
    const parsed = schema.safeParse(JSON.parse(globalThis.localStorage.getItem(key) ?? "null"));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    globalThis.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage may be missing or full; the memory is a convenience.
  }
}

export function readExpanded(scope: CacheScope): Record<string, true> {
  const out: Record<string, true> = {};
  for (const id of read(expandedKey(scope), Expanded) ?? []) out[id] = true;
  return out;
}

export function writeExpanded(scope: CacheScope, pageId: PageId, open: boolean): void {
  const next = readExpanded(scope);
  if (open) next[pageId] = true;
  else delete next[pageId];
  write(expandedKey(scope), Object.keys(next));
}

export function readSectionCollapsed(scope: CacheScope, teamId: TeamId): boolean {
  return read(sectionsKey(scope), Sections)?.includes(teamId) === true;
}

export function writeSectionCollapsed(scope: CacheScope, teamId: TeamId, collapsed: boolean): void {
  const rest = (read(sectionsKey(scope), Sections) ?? []).filter((id) => id !== teamId);
  write(sectionsKey(scope), collapsed ? [...rest, teamId] : rest);
}

export function readCollections(scope: CacheScope): CachedCollections {
  const out: CachedCollections = { databaseIds: {}, viewsByPage: {} };
  for (const entry of read(collectionsKey(scope), Collections) ?? []) {
    out.databaseIds[entry.id] = true;
    if (entry.views.length > 0) out.viewsByPage[entry.id] = entry.views;
  }
  return out;
}

export function writeCollections(scope: CacheScope, data: CachedCollections): void {
  const ids = Object.keys(data.databaseIds).map((id) => PageId.parse(id));
  write(
    collectionsKey(scope),
    ids.map((id) => ({ id, type: "collection", views: data.viewsByPage[id] ?? [] })),
  );
}
