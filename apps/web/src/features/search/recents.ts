import { PageId, type UserId, WorkspaceId } from "@tn/core/contracts";

export const RECENTS_KEY_PREFIX = "tn:v1:recents:";
export const MAX_RECENTS = 20;

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface RecentPageEntry {
  workspaceId: WorkspaceId;
  pageId: PageId;
  title: string;
  /** Epoch ms of the last visit; absent on entries written before it was recorded. */
  visitedAt?: number;
  /** The page has been seen in the sidebar tree, so being absent from it now means it is gone. */
  inTree?: boolean;
  /** Title of the page holding it (a row's database), for entries the tree can't place. */
  parentTitle?: string;
  icon?: string;
  /** A database template: Home tags it, as Notion does. */
  template?: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseEntry(raw: unknown): RecentPageEntry | null {
  if (!isRecord(raw) || typeof raw["title"] !== "string") return null;
  const ws = WorkspaceId.safeParse(raw["workspaceId"]);
  const page = PageId.safeParse(raw["pageId"]);
  if (!ws.success || !page.success) return null;
  const at = raw["visitedAt"];
  return {
    workspaceId: ws.data,
    pageId: page.data,
    title: raw["title"],
    ...(typeof at === "number" ? { visitedAt: at } : {}),
    ...(raw["inTree"] === true ? { inTree: true } : {}),
    ...(typeof raw["parentTitle"] === "string" ? { parentTitle: raw["parentTitle"] } : {}),
    ...(typeof raw["icon"] === "string" ? { icon: raw["icon"] } : {}),
    ...(raw["template"] === true ? { template: true } : {}),
  };
}

function parseRecentsList(raw: unknown): RecentPageEntry[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_RECENTS) return null;
  const list: RecentPageEntry[] = [];
  for (const item of raw) {
    const entry = parseEntry(item);
    if (entry === null) return null;
    list.push(entry);
  }
  return list;
}

export interface RecordRecentPageInput {
  userId: UserId;
  workspaceId: WorkspaceId;
  pageId: PageId;
  title: string;
  /** The page's emoji as just read; null clears a stored one, absent keeps it. */
  icon?: string | null;
  template?: boolean;
  now?: number;
}

function defaultStorage(): KeyValueStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    // Storage disabled: even reading the global throws.
    return null;
  }
}

export function recentsKey(userId: UserId): string {
  return `${RECENTS_KEY_PREFIX}${userId}`;
}

/** The stored list as written, as a change-detecting snapshot. Null when there is none or storage is unavailable. */
export function readRecentsRaw(userId: UserId): string | null {
  try {
    return defaultStorage()?.getItem(recentsKey(userId)) ?? null;
  } catch {
    return null;
  }
}

const listeners = new Set<() => void>();

/** Calls `listener` when the stored recents change, in this tab or another. */
export function subscribeRecents(listener: () => void): () => void {
  listeners.add(listener);
  globalThis.addEventListener?.("storage", listener);
  return () => {
    listeners.delete(listener);
    globalThis.removeEventListener?.("storage", listener);
  };
}

function writeRecents(userId: UserId, next: readonly RecentPageEntry[], storage: KeyValueStorage): void {
  storage.setItem(recentsKey(userId), JSON.stringify(next));
  for (const listener of listeners) listener();
}

function readAllRecents(userId: UserId, storage: KeyValueStorage | null): RecentPageEntry[] {
  if (storage === null) return [];
  const key = recentsKey(userId);
  const raw = storage.getItem(key);
  if (raw === null) return [];
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch {
    storage.removeItem(key);
    return [];
  }
  const parsed = parseRecentsList(parsedJson);
  if (parsed === null) {
    storage.removeItem(key);
    return [];
  }
  return parsed;
}

const templateFlag = ({ template }: RecordRecentPageInput) => (template === true ? { template: true } : {});

export function recordRecentPage(
  input: RecordRecentPageInput,
  storage: KeyValueStorage | null = defaultStorage(),
): void {
  if (storage === null) return;
  const existing = readAllRecents(input.userId, storage);
  const isSame = (entry: RecentPageEntry) => entry.workspaceId === input.workspaceId && entry.pageId === input.pageId;
  const filtered = existing.filter((entry) => !isSame(entry));
  const previous = existing.find(isSame);
  const icon = input.icon === undefined ? previous?.icon : (input.icon ?? undefined);
  const next: RecentPageEntry[] = [
    {
      workspaceId: input.workspaceId,
      pageId: input.pageId,
      title: input.title,
      visitedAt: input.now ?? Date.now(),
      ...(previous?.inTree === true ? { inTree: true } : {}),
      ...(previous?.parentTitle === undefined ? {} : { parentTitle: previous.parentTitle }),
      ...(icon === undefined ? {} : { icon }),
      ...templateFlag(input),
    },
    ...filtered,
  ].slice(0, MAX_RECENTS);
  writeRecents(input.userId, next, storage);
}

export function listRecents(
  userId: UserId,
  workspaceId: WorkspaceId,
  storage: KeyValueStorage | null = defaultStorage(),
): RecentPageEntry[] {
  return readAllRecents(userId, storage).filter((entry) => entry.workspaceId === workspaceId);
}

/** Marks the entries the sidebar tree holds. Database rows are never in it, so they stay unmarked. */
export function markRecentsInTree(
  userId: UserId,
  isInTree: (pageId: PageId) => boolean,
  storage: KeyValueStorage | null = defaultStorage(),
): void {
  if (storage === null) return;
  let changed = false;
  const next = readAllRecents(userId, storage).map((entry) => {
    if (entry.inTree === true || !isInTree(entry.pageId)) return entry;
    changed = true;
    return { ...entry, inTree: true };
  });
  if (changed) writeRecents(userId, next, storage);
}

export interface RecentDetail {
  pageId: PageId;
  title: string;
  parentTitle: string | undefined;
  icon: string | null;
}

/** Updates an existing entry with its title, place and icon as last read from the server. */
export function setRecentDetail(
  userId: UserId,
  detail: RecentDetail,
  storage: KeyValueStorage | null = defaultStorage(),
): void {
  if (storage === null) return;
  const icon = detail.icon ?? undefined;
  let changed = false;
  const next = readAllRecents(userId, storage).map((entry) => {
    const same = entry.title === detail.title && entry.parentTitle === detail.parentTitle && entry.icon === icon;
    if (entry.pageId !== detail.pageId || same) return entry;
    changed = true;
    const updated: RecentPageEntry = { ...entry, title: detail.title };
    delete updated.parentTitle;
    delete updated.icon;
    if (detail.parentTitle !== undefined) updated.parentTitle = detail.parentTitle;
    if (icon !== undefined) updated.icon = icon;
    return updated;
  });
  if (changed) writeRecents(userId, next, storage);
}

/** Drops recents whose page left the loaded sidebar tree (trashed, deleted or no longer shared). */
export function liveRecents(
  entries: readonly RecentPageEntry[],
  tree: { loaded: boolean; pages: Readonly<Record<string, unknown>> },
): RecentPageEntry[] {
  return entries.filter((e) => !(tree.loaded && e.inTree === true && tree.pages[e.pageId] === undefined));
}

/** The Recent list's section for a visit: since local midnight is "Today". */
export function recentGroup(visitedAt: number | undefined, now: number = Date.now()): "Today" | "Earlier" {
  return visitedAt !== undefined && visitedAt >= new Date(now).setHours(0, 0, 0, 0) ? "Today" : "Earlier";
}
