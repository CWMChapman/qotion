import type { UserId } from "@tn/core/contracts";
import type { ReadCache } from "../api/read-cache.ts";
import { getUserDb, OutboxItem, ResponseRow, UserWipedError, type UserDb } from "./db.ts";
import { workspaceIdOfPath } from "./keys.ts";
import { overlayPending } from "./overlay.ts";

const ALLOWLIST_PATTERNS: readonly RegExp[] = [
  /^\/api\/v1\/me$/,
  /^\/api\/v1\/me\/prefs$/,
  /^\/api\/v1\/workspaces$/,
  /^\/api\/v1\/workspaces\/[^/?#]+$/,
  /^\/api\/v1\/workspaces\/[^/?#]+\/pages\/tree$/,
  /^\/api\/v1\/workspaces\/[^/?#]+\/pages\/[^/?#]+$/,
  /^\/api\/v1\/workspaces\/[^/?#]+\/collections\/[^/?#]+$/,
  /^\/api\/v1\/workspaces\/[^/?#]+\/collections\/[^/?#]+\/rows$/,
];

function parsePath(path: string): { pathname: string; search: string } {
  const url = new URL(path, "http://local");
  const trimmed = url.pathname.replace(/\/+$/, "");
  const pathname = trimmed === "" ? "/" : trimmed;
  url.searchParams.sort();
  const query = url.searchParams.toString();
  return { pathname, search: query === "" ? "" : `?${query}` };
}

/** Canonical cache key: normalized path with sorted query params and no hash. */
export function canonicalCacheKey(path: string): string {
  const { pathname, search } = parsePath(path);
  return `${pathname}${search}`;
}

/** True only for the allowlisted GET routes. */
export function isCacheablePath(path: string): boolean {
  const { pathname } = parsePath(path);
  return ALLOWLIST_PATTERNS.some((pattern) => pattern.test(pathname));
}

export interface OfflineReadCache extends ReadCache {
  drop(key: { userId: UserId; path: string }): Promise<void>;
  has(userId: UserId, path: string): Promise<boolean>;
  cachedWorkspaceIds(userId: UserId): Promise<string[]>;
}

export interface CreateReadCacheOptions {
  now?: () => string;
}

async function readOutboxItems(db: UserDb): Promise<OutboxItem[]> {
  const rawOutbox = await db.getAll("outbox");
  const outboxItems: OutboxItem[] = [];
  for (const entry of rawOutbox) {
    const item = OutboxItem.safeParse(entry);
    if (item.success) outboxItems.push(item.data);
  }
  return outboxItems;
}

/** Runs a cache operation; a wiped (signed-out) user's cache is empty and not written to, so the call degrades to `fallback`. */
async function unlessWiped<T>(fallback: T, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof UserWipedError) return fallback;
    throw err;
  }
}

/** Per-user IndexedDB read cache with allowlist, canonical keys, and pending-outbox overlay. */
export function createReadCache(options: CreateReadCacheOptions = {}): OfflineReadCache {
  const now = options.now ?? (() => new Date().toISOString());
  const getDb = getUserDb;

  return {
    async get({ userId, path }) {
      if (!isCacheablePath(path)) return undefined;
      const key = canonicalCacheKey(path);
      return unlessWiped(undefined, async () => {
        const db = await getDb(userId);
        const parsed = ResponseRow.safeParse(await db.get("responses", key));
        if (!parsed.success) return undefined;
        return overlayPending(key, parsed.data.body, await readOutboxItems(db));
      });
    },

    async put({ userId, path }, value) {
      if (!isCacheablePath(path)) return;
      const key = canonicalCacheKey(path);
      await unlessWiped(undefined, async () => {
        const db = await getDb(userId);
        const row: ResponseRow = { v: 1, body: value, storedAt: now(), workspaceId: workspaceIdOfPath(key) };
        await db.put("responses", row, key);
      });
    },

    async drop({ userId, path }) {
      if (!isCacheablePath(path)) return;
      await unlessWiped(undefined, async () => (await getDb(userId)).delete("responses", canonicalCacheKey(path)));
    },

    async has(userId, path) {
      if (!isCacheablePath(path)) return false;
      return unlessWiped(false, async () => {
        const db = await getDb(userId);
        return ResponseRow.safeParse(await db.get("responses", canonicalCacheKey(path))).success;
      });
    },

    async cachedWorkspaceIds(userId) {
      return unlessWiped<string[]>([], async () => {
        const db = await getDb(userId);
        const ids = new Set<string>();
        for (const raw of await db.getAll("responses")) {
          const parsed = ResponseRow.safeParse(raw);
          if (parsed.success && parsed.data.workspaceId !== null) ids.add(parsed.data.workspaceId);
        }
        return [...ids];
      });
    },
  };
}

/** Registers the IndexedDB read cache on the client; a no-op where IndexedDB is missing. Returns whether it was installed. */
export function installReadCache(
  client: { setReadCache(cache: ReadCache | null): void },
  hasIndexedDb: boolean = typeof indexedDB !== "undefined",
): boolean {
  if (!hasIndexedDb) return false;
  client.setReadCache(createReadCache());
  return true;
}
