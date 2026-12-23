import { UserId, type DeviceAccount } from "@tn/core/contracts";
import { z } from "zod";
import { activateUser } from "./db.ts";

export const ACCOUNTS_STORAGE_KEY = "tn:v1:accounts";

export const OfflineAccount = z.object({
  index: z.number().int().min(0),
  userId: UserId,
  name: z.string(),
});
export type OfflineAccount = z.infer<typeof OfflineAccount>;

const OfflineAccountList = z.array(OfflineAccount);

function defaultStorage(): Storage | null {
  return typeof localStorage !== "undefined" ? localStorage : null;
}

/** Reads the offline account directory from `localStorage`, discarding corrupt/stale data. */
export function loadOfflineAccounts(storage: Storage | null = defaultStorage()): OfflineAccount[] {
  if (storage === null) return [];
  const raw = storage.getItem(ACCOUNTS_STORAGE_KEY);
  if (raw === null) return [];
  try {
    const parsed = OfflineAccountList.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

/** Persists `{ index, userId, name }` only (no emails or tokens) for offline `/u/:n` boot. */
export function saveOfflineAccounts(
  accounts: readonly Pick<DeviceAccount, "index" | "userId" | "name">[],
  storage: Storage | null = defaultStorage(),
): void {
  // The server lists these users as signed in: a wiped user who signed in again may use the database again.
  for (const a of accounts) activateUser(a.userId);
  if (storage === null) return;
  const trimmed: OfflineAccount[] = accounts.map((a) => ({
    index: a.index,
    userId: a.userId,
    name: a.name,
  }));
  storage.setItem(ACCOUNTS_STORAGE_KEY, JSON.stringify(trimmed));
}

/** Resolves an account route index (`/u/:n`) to its `UserId` when offline. */
export function resolveOfflineUserId(
  accountIndex: number,
  storage: Storage | null = defaultStorage(),
): UserId | null {
  const match = loadOfflineAccounts(storage).find((a) => a.index === accountIndex);
  return match !== undefined ? match.userId : null;
}

/** Removes a single user from `tn:v1:accounts` during `wipeUser`. */
export function removeOfflineAccount(
  userId: UserId,
  storage: Storage | null = defaultStorage(),
): void {
  if (storage === null) return;
  const remaining = loadOfflineAccounts(storage).filter((a) => a.userId !== userId);
  if (remaining.length === 0) {
    storage.removeItem(ACCOUNTS_STORAGE_KEY);
  } else {
    storage.setItem(ACCOUNTS_STORAGE_KEY, JSON.stringify(remaining));
  }
}
