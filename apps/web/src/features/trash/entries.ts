import type { Instant, PageId, SearchHit, TeamId, TrashItem } from "@tn/core/contracts";
import { ApiError } from "../../common/api/index.ts";
import { isOfflineError } from "../../common/offline/errors.ts";

/** One row of the trash panel: a group root from `listTrash`, or a search hit from `searchWorkspace?scope=trash`. */
export interface TrashEntry {
  id: PageId;
  title: string;
  teamId: TeamId;
  parentTitle: string | null;
  trashedAt: Instant | null;
  isDatabase?: boolean | undefined;
}

export function entryFromItem(item: TrashItem): TrashEntry {
  return {
    id: item.id,
    title: item.title,
    teamId: item.teamId,
    parentTitle: item.parentTitle,
    trashedAt: item.trashedAt,
    isDatabase: item.isDatabase,
  };
}

/** Search hits carry no trashed timestamp; the panel falls back to the parent line. */
export function entryFromHit(hit: SearchHit): TrashEntry {
  return { id: hit.pageId, title: hit.title, teamId: hit.teamId, parentTitle: hit.parentTitle, trashedAt: null };
}

const OFFLINE_TEXT = "You're offline — this needs a connection";
const GENERIC_TEXT = "Something went wrong. Please try again.";

export function errorCode(err: unknown): string | null {
  return err instanceof ApiError ? err.code : null;
}

/** Never the server's developer message or a raw code; `entry` names the parent to restore first. */
export function toErrorMessage(err: unknown, entry?: TrashEntry): string {
  const code = errorCode(err);
  if (isOfflineError(err) || code === "NETWORK") return OFFLINE_TEXT;
  if (code === "PAGE_TRASHED") {
    const parent = entry?.parentTitle ?? null;
    if (parent === null) return "Restore its parent first";
    return `Restore “${parent === "" ? "Untitled" : parent}” first`;
  }
  if (code === "NOT_FOUND") return "That page no longer exists";
  if (code === "FORBIDDEN") return "You don't have permission to do that";
  return GENERIC_TEXT;
}

export function without(entries: readonly TrashEntry[], pageId: PageId): TrashEntry[] {
  return entries.filter((entry) => entry.id !== pageId);
}

export function withoutId(ids: readonly PageId[], pageId: PageId): PageId[] {
  return ids.filter((id) => id !== pageId);
}

export function insertAt(entries: readonly TrashEntry[], index: number, entry: TrashEntry): TrashEntry[] {
  return [...entries.slice(0, index), entry, ...entries.slice(index)];
}
