import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import { z } from "zod";
import { UserId, WorkspaceId } from "@tn/core/contracts";
import { userDbName } from "./keys.ts";

export const USER_DB_VERSION = 1;

// Values are Zod-parsed on read: a row that fails to parse is treated as absent (team-notes-coding §5, `tn:v1:`).

export const ResponseRow = z.object({
  v: z.literal(1),
  body: z.unknown(),
  storedAt: z.iso.datetime({ offset: true }),
  /** The `/workspaces/<id>` path segment; null for `/me`, `/me/prefs`, `/workspaces`. */
  workspaceId: z.string().nullable(),
});
export type ResponseRow = z.infer<typeof ResponseRow>;

export const OutboxItem = z.object({
  v: z.literal(1),
  userId: UserId,
  workspaceId: WorkspaceId,
  accountIndex: z.number().int().min(0),
  clientMutationId: z.string().min(1),
  /** The `database.patchRow` kind. */
  kind: z.string().min(1),
  method: z.literal("PATCH"),
  path: z.string().min(1),
  body: z.unknown(),
  /** Row version the client last saw; replayed as `If-Match`. */
  baseVersion: z.number().int().nullable(),
  createdAt: z.iso.datetime({ offset: true }),
});
export type OutboxItem = z.infer<typeof OutboxItem>;

export const DocRow = z.object({
  v: z.literal(1),
  docName: z.string().min(1),
  workspaceId: WorkspaceId,
  pending: z.boolean(),
  updatedAt: z.iso.datetime({ offset: true }),
});
export type DocRow = z.infer<typeof DocRow>;

export const FailedItem = z.object({
  v: z.literal(1),
  /** Owner of the failed item; absent on items written before it was recorded. */
  userId: UserId.optional(),
  workspaceId: WorkspaceId,
  kind: z.string().min(1),
  path: z.string().min(1),
  code: z.string().min(1),
  at: z.iso.datetime({ offset: true }),
  /** The queued write, kept so the user can retry it; absent on items parked before it was recorded. */
  method: OutboxItem.shape.method.optional(),
  body: z.unknown().optional(),
  accountIndex: z.number().int().min(0).optional(),
  clientMutationId: z.string().min(1).optional(),
  /** Row or page name, when known at the time of parking. */
  title: z.string().optional(),
});
export type FailedItem = z.infer<typeof FailedItem>;

/** Key of one parked item, in the `failed` store and in memory. */
export const failedKey = (item: FailedItem): string => item.clientMutationId ?? `${item.path}|${item.at}`;

export const USER_STORES = ["responses", "outbox", "docs", "failed"] as const;
export type UserStoreName = (typeof USER_STORES)[number];

interface UserDbSchema extends DBSchema {
  responses: { key: string; value: ResponseRow; indexes: { byWorkspace: string } };
  outbox: { key: number; value: OutboxItem; indexes: { byWorkspace: string } };
  docs: { key: string; value: DocRow; indexes: { byWorkspace: string } };
  failed: { key: string; value: FailedItem; indexes: { byWorkspace: string } };
}

export type UserDb = IDBPDatabase<UserDbSchema>;

/** Thrown when a write or read reaches a user's database after `wipeUser` and before that user is active again. */
export class UserWipedError extends Error {
  constructor(userId: UserId) {
    super(`offline data of ${userId} was wiped`);
    this.name = "UserWipedError";
  }
}

// Users wiped and not yet signed in again. A late async writer (an in-flight GET, a queued flush) must not
// re-create a signed-out user's database (ADR-0008 sign-out wipe); `activateUser` lifts the block on sign-in.
const wipedUsers = new Set<UserId>();

/** Blocks every database open for `userId` until `activateUser`; called first thing by `wipeUser`. */
export function markUserWiped(userId: UserId): void {
  wipedUsers.add(userId);
}

/** The user is (again) signed in on this device: database opens are allowed. */
export function activateUser(userId: UserId): void {
  wipedUsers.delete(userId);
}

export function isUserWiped(userId: UserId): boolean {
  return wipedUsers.has(userId);
}

const sharedDbs = new Map<UserId, Promise<UserDb>>();

/** Opens (creating) the signed-in user's database; it closes with the user's other resources on a wipe. */
export async function openUserDb(userId: UserId): Promise<UserDb> {
  if (wipedUsers.has(userId)) throw new UserWipedError(userId);
  // Set once the database is open, so a version change requested by another tab can close it.
  const handle: { db: UserDb | null } = { db: null };
  // A closed handle must not stay shared, or every later caller gets "connection is closing".
  const drop = (): void => {
    handle.db?.close();
    sharedDbs.delete(userId);
  };
  const db = await openDB<UserDbSchema>(userDbName(userId), USER_DB_VERSION, {
    upgrade(upgrading) {
      upgrading.createObjectStore("responses").createIndex("byWorkspace", "workspaceId");
      // Auto-increment key = FIFO sequence (`seq`); iterate by key to replay in order.
      upgrading.createObjectStore("outbox", { autoIncrement: true }).createIndex("byWorkspace", "workspaceId");
      upgrading.createObjectStore("docs").createIndex("byWorkspace", "workspaceId");
      upgrading.createObjectStore("failed").createIndex("byWorkspace", "workspaceId");
    },
    blocking(_current, next) {
      // No next version means another tab is deleting the database (sign-out wipe): do not re-create it.
      if (next === null) markUserWiped(userId);
      drop();
    },
    terminated: drop,
  });
  handle.db = db;
  // A wipe that started while this open was in flight could not close a handle it did not know yet.
  if (wipedUsers.has(userId)) {
    db.close();
    throw new UserWipedError(userId);
  }
  registerUserResource(userId, () => db.close());
  return db;
}

/** A connection that is closed or closing refuses new transactions. */
function isClosed(db: UserDb): boolean {
  try {
    // Nothing is queued on it, so it commits at once.
    db.transaction("responses");
    return false;
  } catch (error) {
    if (error instanceof DOMException && error.name === "InvalidStateError") return true;
    throw error;
  }
}

function openShared(userId: UserId): Promise<UserDb> {
  const opening = openUserDb(userId).catch((err: unknown) => {
    if (sharedDbs.get(userId) === opening) sharedDbs.delete(userId);
    throw err;
  });
  sharedDbs.set(userId, opening);
  // Registered up front so a wipe forgets an open that is still in flight.
  registerUserResource(userId, () => {
    if (sharedDbs.get(userId) === opening) sharedDbs.delete(userId);
  });
  return opening;
}

/**
 * The one shared connection to the user's database (opened lazily, closed by `closeUserResources`).
 * Callers must not close it. A cached handle that has closed is dropped and reopened.
 * Rejects with `UserWipedError` after a wipe, so late writers cannot refill a deleted database.
 */
export function getUserDb(userId: UserId): Promise<UserDb> {
  const existing = sharedDbs.get(userId);
  if (existing === undefined) return openShared(userId);
  return existing.then((db) => {
    if (!isClosed(db)) return db;
    // Concurrent callers share the one reopen.
    if (sharedDbs.get(userId) === existing) sharedDbs.delete(userId);
    return getUserDb(userId);
  });
}

type Closer = () => Promise<void> | void;
const registry = new Map<UserId, Set<Closer>>();

/** Registers something that must stop before the user's data is deleted (flusher, persistence, db). Returns an unregister fn. */
export function registerUserResource(userId: UserId, close: Closer): () => void {
  const closers = registry.get(userId) ?? new Set<Closer>();
  closers.add(close);
  registry.set(userId, closers);
  return () => {
    closers.delete(close);
    if (closers.size === 0 && registry.get(userId) === closers) registry.delete(userId);
  };
}

/** Calls every registered closer once (all of them, even if one throws), then forgets them. */
export async function closeUserResources(userId: UserId): Promise<void> {
  const closers = [...(registry.get(userId) ?? [])];
  registry.delete(userId);
  const failures: unknown[] = [];
  for (const close of closers) {
    try {
      await close();
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length > 0) throw new AggregateError(failures, `closing resources of ${userId} failed`);
}
