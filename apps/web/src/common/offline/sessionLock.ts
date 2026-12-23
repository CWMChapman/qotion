// Users whose server session ended without a log out. Their local data and unsent edits stay in their own
// databases (nothing is deleted or blocked here), which no other account opens; signing in again replays them.
import { UserId } from "@tn/core/contracts";
import { z } from "zod";
import { isUserWiped } from "./db.ts";

export const REAUTH_KEY = "tn:v1:reauth";

const LockedUser = z.object({ v: z.literal(1), userId: UserId, email: z.string(), at: z.iso.datetime({ offset: true }) });
export type LockedUser = z.infer<typeof LockedUser>;

const LockedList = z.array(LockedUser);
const NONE: readonly LockedUser[] = [];
const listeners = new Set<() => void>();
let cache: { raw: string; list: readonly LockedUser[] } | null = null;

function storage(): Storage | null {
  return typeof localStorage !== "undefined" ? localStorage : null;
}

function parse(raw: string): readonly LockedUser[] {
  try {
    const parsed = LockedList.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : NONE;
  } catch {
    return NONE;
  }
}

/** The same array until the stored value changes (usable as a `useSyncExternalStore` snapshot). */
export function lockedUsers(): readonly LockedUser[] {
  const raw = storage()?.getItem(REAUTH_KEY) ?? null;
  if (raw === null) return NONE;
  if (cache?.raw !== raw) cache = { raw, list: parse(raw) };
  return cache.list;
}

export const isLocked = (userId: UserId): boolean => lockedUsers().some((u) => u.userId === userId);

function write(list: readonly LockedUser[]): void {
  try {
    if (list.length === 0) storage()?.removeItem(REAUTH_KEY);
    else storage()?.setItem(REAUTH_KEY, JSON.stringify(list));
  } catch {
    // Storage blocked or full: no prompt survives a reload, but nothing is deleted either.
  }
  for (const fn of [...listeners]) fn();
}

/** A no-op for a user who logged out here (a late 401 must not ask them back). */
export function lockUser(userId: UserId, email = ""): void {
  if (isUserWiped(userId)) return;
  const list = lockedUsers();
  const existing = list.find((u) => u.userId === userId);
  if (existing === undefined) write([...list, { v: 1, userId, email, at: new Date().toISOString() }]);
  else if (existing.email === "" && email !== "") write(list.map((u) => (u === existing ? { ...u, email } : u)));
}

export function unlockUser(userId: UserId): void {
  if (isLocked(userId)) write(lockedUsers().filter((u) => u.userId !== userId));
}

/** Calls `fn` on every change, including one made by another tab. Returns the unsubscribe function. */
export function onLockChange(fn: () => void): () => void {
  listeners.add(fn);
  const onStorage = (event: StorageEvent): void => {
    if (event.key === REAUTH_KEY) fn();
  };
  const hasWindow = typeof window !== "undefined";
  if (hasWindow) window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(fn);
    if (hasWindow) window.removeEventListener("storage", onStorage);
  };
}
