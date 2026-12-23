import type { UserId, WorkspaceId } from "@tn/core/contracts";
import { getUserDb as getDb, OutboxItem } from "./db.ts";
import { withUserLock } from "./lock.ts";
import { setOutboxCount } from "./pending.ts";

/** A row is a page: `/rows/:id` and `/pages/:id` name the same one. */
const PAGE_ID = /\/(?:pages|rows)\/([^/?#]+)$/;
/** Where this tab's own replays moved a page: `user:page:from` -> the version after that one write. */
const ownWrites = new Map<string, number>();

export interface OutboxEntry {
  seq: number;
  item: OutboxItem;
}

const queuedListeners = new Set<(userId: UserId) => void>();

/** Tells the flusher that a write was queued: a gateway error queues one with no "online" event or reconnect to follow. */
export function onQueued(fn: (userId: UserId) => void): () => void {
  queuedListeners.add(fn);
  return () => {
    queuedListeners.delete(fn);
  };
}

function noteQueued(userId: UserId): void {
  for (const fn of [...queuedListeners]) fn(userId);
}

/** Appends a validated outbox item in FIFO order and updates the pending count. */
export async function enqueue(item: OutboxItem): Promise<number> {
  const parsed = OutboxItem.parse(item);
  const db = await getDb(parsed.userId);
  const seq = await db.add("outbox", parsed);
  setOutboxCount(parsed.userId, await db.count("outbox"));
  noteQueued(parsed.userId);
  return seq;
}

/**
 * Queues `item` in place of any earlier item of its kind and path, in one transaction. It keeps the earliest
 * item's `baseVersion`: the replaced writes never reached the server, so that is still the version edited from.
 */
export async function replaceQueued(item: OutboxItem): Promise<number> {
  const parsed = OutboxItem.parse(item);
  // Under the flusher's lock: replacing a rename while it is on the wire would make the new one stale.
  return withUserLock(parsed.userId, () => replace(parsed));
}

async function replace(parsed: OutboxItem): Promise<number> {
  const { userId, path, kind } = parsed;
  const db = await getDb(userId);
  const tx = db.transaction("outbox", "readwrite");
  let baseVersion = rebasedBase(parsed);
  let replaced = false;
  let cursor = await tx.store.openCursor();
  while (cursor !== null) {
    const old = OutboxItem.safeParse(cursor.value);
    if (old.success && old.data.kind === kind && old.data.path === path) {
      if (!replaced) baseVersion = rebasedBase(old.data);
      replaced = true;
      await cursor.delete();
    }
    cursor = await cursor.continue();
  }
  const seq = await tx.store.add({ ...parsed, baseVersion });
  await tx.done;
  setOutboxCount(userId, await db.count("outbox"));
  noteQueued(userId);
  return seq;
}

/** The version a queued rename was edited from, moved past this user's own replayed writes. */
export function rebasedBase({ userId, kind, path, baseVersion }: OutboxItem): number | null {
  if (kind !== "page.title") return baseVersion;
  const pageId = PAGE_ID.exec(path)?.[1];
  let version = baseVersion;
  while (version !== null) {
    const next = ownWrites.get(`${userId}:${pageId}:${version}`);
    if (next === undefined) break;
    version = next;
  }
  return version;
}

/**
 * Called by the flusher, under the user lock, when a replayed write left its page at `version`. One write adds
 * one version, so a queued rename made from `version - 1` is still current; any other writer leaves it stale.
 */
export async function rebaseTitles(userId: UserId, path: string, version: number): Promise<void> {
  const pageId = PAGE_ID.exec(path)?.[1];
  if (pageId === undefined) return;
  ownWrites.set(`${userId}:${pageId}:${version - 1}`, version);
  const db = await getDb(userId);
  const tx = db.transaction("outbox", "readwrite");
  let cursor = await tx.store.openCursor();
  while (cursor !== null) {
    const old = OutboxItem.safeParse(cursor.value);
    const rename = old.success && old.data.kind === "page.title" && PAGE_ID.exec(old.data.path)?.[1] === pageId;
    if (rename && old.data.baseVersion === version - 1) await cursor.update({ ...old.data, baseVersion: version });
    cursor = await cursor.continue();
  }
  await tx.done;
}

/** Lists queued outbox items for a user in FIFO sequence order, optionally filtered by workspace. */
export async function list(userId: UserId, workspaceId?: WorkspaceId): Promise<OutboxEntry[]> {
  const db = await getDb(userId);
  const tx = db.transaction("outbox", "readonly");
  const entries: OutboxEntry[] = [];
  let cursor = await tx.store.openCursor();
  while (cursor !== null) {
    const parsed = OutboxItem.safeParse(cursor.value);
    if (parsed.success && (workspaceId === undefined || parsed.data.workspaceId === workspaceId)) {
      entries.push({ seq: cursor.primaryKey, item: parsed.data });
    }
    cursor = await cursor.continue();
  }
  await tx.done;
  return entries;
}

/** Removes a queued item by sequence key and refreshes the pending count. */
export async function remove(userId: UserId, seq: number): Promise<void> {
  const db = await getDb(userId);
  await db.delete("outbox", seq);
  setOutboxCount(userId, await db.count("outbox"));
}
