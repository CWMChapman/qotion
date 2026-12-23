// Writes the server refused: kept on the device until the user retries or discards them.
import type { UserId } from "@tn/core/contracts";
import { z } from "zod";
import { randomUuid } from "../id/randomUuid.ts";
import { FailedItem, failedKey, getUserDb, OutboxItem } from "./db.ts";
import { addFailed, removeFailed, setOutboxCount } from "./pending.ts";

export { loadFailed } from "./pending.ts";

const ROW_PATH = /\/rows\/([^/?#]+)$/;
const NamedRow = z.object({ id: z.string(), title: z.string().min(1) });
const CachedRows = z.object({ rows: z.array(z.unknown()) });
const TitleBody = z.object({ title: z.string() });

function titleIn(body: unknown, rowId: string): string | undefined {
  const list = CachedRows.safeParse(body);
  for (const candidate of list.success ? list.data.rows : []) {
    const row = NamedRow.safeParse(candidate);
    if (row.success && row.data.id === rowId) return row.data.title;
  }
  return undefined;
}

/** The name of the row a queued patch targets, from the cached row lists; undefined when not cached. */
export async function rowTitle(item: OutboxItem): Promise<string | undefined> {
  const rowId = ROW_PATH.exec(item.path)?.[1];
  if (rowId === undefined) return undefined;
  try {
    const db = await getUserDb(item.userId);
    const cached = await db.getAllFromIndex("responses", "byWorkspace", item.workspaceId);
    return cached.map((response) => titleIn(response.body, rowId)).find((title) => title !== undefined);
  } catch {
    // The name is a nicety: without it the failure says "a row".
    return undefined;
  }
}

export async function recordFailed(item: FailedItem & { userId: UserId }): Promise<void> {
  const parsed = FailedItem.parse(item);
  await (await getUserDb(item.userId)).put("failed", parsed, failedKey(parsed));
  addFailed(parsed);
}

export async function discardFailed(userId: UserId, key: string): Promise<void> {
  await (await getUserDb(userId)).delete("failed", key);
  removeFailed(key);
}

const requeuedListeners = new Set<(userId: UserId) => void>();

/** Tells the flusher that a retried write is waiting in the outbox. */
export function onRequeued(fn: (userId: UserId) => void): () => void {
  requeuedListeners.add(fn);
  return () => {
    requeuedListeners.delete(fn);
  };
}

/**
 * Queues the write again without a base version: the user chose to apply it over whatever is there.
 * One transaction, so a second click (here or in another tab) finds the row gone and queues nothing.
 */
export async function retryFailed(userId: UserId, key: string): Promise<void> {
  const db = await getUserDb(userId);
  const tx = db.transaction(["failed", "outbox"], "readwrite");
  const stored = FailedItem.safeParse(await tx.objectStore("failed").get(key));
  // Gone: already retried or discarded, so it must not be applied twice.
  if (!stored.success) return removeFailed(key);
  const item = OutboxItem.safeParse({
    ...stored.data,
    userId,
    clientMutationId: randomUuid(),
    baseVersion: null,
    createdAt: new Date().toISOString(),
  });
  if (!item.success) return;
  await tx.objectStore("outbox").add(item.data);
  await tx.objectStore("failed").delete(key);
  await tx.done;
  setOutboxCount(userId, await db.count("outbox"));
  removeFailed(key);
  for (const fn of [...requeuedListeners]) fn(userId);
}

const REASONS: Readonly<Record<string, string>> = {
  NOT_FOUND: "it was deleted or moved to Trash",
  PAGE_TRASHED: "it was deleted or moved to Trash",
  STALE_VERSION: "someone else changed it first",
  FORBIDDEN: "you no longer have access",
};

/** Plain words for one parked write: what it was and why it was not saved. */
export function describeFailed(item: FailedItem): { what: string; why: string } {
  const why = REASONS[item.code] ?? "the server refused it";
  if (item.kind === "database.patchRow") return { what: `Change to “${item.title ?? "a row"}”`, why };
  if (item.kind === "page.cover") return { what: "Cover change", why };
  const body = TitleBody.safeParse(item.body);
  if (item.kind === "page.title" && body.success) return { what: `Rename to “${body.data.title}”`, why };
  return { what: "A change", why };
}
