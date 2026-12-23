import { UserId } from "@tn/core/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { activateUser, markUserWiped } from "./db.ts";
import { isLocked, lockedUsers, lockUser, REAUTH_KEY, unlockUser } from "./sessionLock.ts";

const USER_A = UserId.parse("01950000-0000-7000-8000-00000000000a");

beforeEach(() => {
  const map = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  });
  activateUser(USER_A);
});

describe("sessionLock", () => {
  it("persists across a reload and unlocks", async () => {
    lockUser(USER_A);
    lockUser(USER_A, "a@example.com");
    vi.resetModules();
    const reloaded = await import("./sessionLock.ts");
    expect(reloaded.lockedUsers()).toMatchObject([{ v: 1, userId: USER_A, email: "a@example.com" }]);
    unlockUser(USER_A);
    expect(isLocked(USER_A)).toBe(false);
    expect(localStorage.getItem(REAUTH_KEY)).toBeNull();
  });

  it("ignores a malformed value and never locks a logged-out user", () => {
    localStorage.setItem(REAUTH_KEY, "{not json");
    expect(lockedUsers()).toEqual([]);
    localStorage.setItem(REAUTH_KEY, JSON.stringify([{ userId: 1 }]));
    expect(lockedUsers()).toEqual([]);
    markUserWiped(USER_A);
    lockUser(USER_A);
    expect(isLocked(USER_A)).toBe(false);
  });
});
