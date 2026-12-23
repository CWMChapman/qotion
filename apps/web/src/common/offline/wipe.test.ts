import "fake-indexeddb/auto";
import { UserId, WorkspaceId, type DeviceAccount } from "@tn/core/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createAccountDirectory } from "../api/accounts.ts";
import { createApiClient, probeWorkspaceAccess } from "../api/client.ts";
import { saveOfflineAccounts } from "./accounts.ts";
import { activateUser, closeUserResources, openUserDb, registerUserResource } from "./db.ts";
import { docName, userDbName } from "./keys.ts";
import { createReadCache } from "./read-cache.ts";
import { isLocked, lockUser } from "./sessionLock.ts";
import {
  BLOCKED_WIPE_TIMEOUT_MS,
  createAccountLostHandler,
  PENDING_WIPE_KEY,
  retryPendingWipes,
  wipeUser,
  wipeWorkspace,
} from "./wipe.ts";

const USER_A = UserId.parse("01950000-0000-7000-8000-00000000000a");
const USER_B = UserId.parse("01950000-0000-7000-8000-00000000000b");
const W1 = WorkspaceId.parse("01950000-0000-7000-8000-000000000011");
const W2 = WorkspaceId.parse("01950000-0000-7000-8000-000000000012");

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makeAccount(index: number, userId: UserId): DeviceAccount {
  return { index, userId, email: `u${index}@example.com`, name: `User ${index}`, image: null };
}

function fakeStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k) => map.get(k) ?? null,
    key: (i) => [...map.keys()][i] ?? null,
    removeItem: (k) => void map.delete(k),
    setItem: (k, v) => void map.set(k, v),
  };
}

beforeEach(async () => {
  vi.stubGlobal("localStorage", fakeStorage());
  // Each test starts with both users signed in (a wiped user stays blocked until then).
  activateUser(USER_A);
  activateUser(USER_B);
  await closeUserResources(USER_A);
  await closeUserResources(USER_B);
  if (typeof localStorage !== "undefined") localStorage.clear();
  const dbs = await indexedDB.databases();
  for (const db of dbs) {
    if (typeof db.name === "string") {
      await new Promise<void>((resolve) => {
        const req = indexedDB.deleteDatabase(db.name!);
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
      });
    }
  }
});

describe("wipe", () => {
  it("isolates users, closes open UserDb + registered persistence, and removes A while leaving B", async () => {
    const cache = createReadCache();
    await cache.put({ userId: USER_A, path: "/api/v1/me" }, { id: USER_A });
    await cache.put({ userId: USER_B, path: "/api/v1/me" }, { id: USER_B });
    await openUserDb(USER_A);
    const persistenceClose = vi.fn();
    registerUserResource(USER_A, persistenceClose);

    // Create a per-doc y-indexeddb database for USER_A
    await new Promise<void>((resolve) => {
      const req = indexedDB.open(docName(USER_A, "p1"), 1);
      req.onsuccess = () => {
        req.result.close();
        resolve();
      };
    });

    saveOfflineAccounts([makeAccount(0, USER_A), makeAccount(1, USER_B)]);
    localStorage.setItem(`tn:v1:recents:${USER_A}`, "[]");
    localStorage.setItem(`tn:v1:recents:${USER_B}`, "[]");

    for (const kind of ["sidebar-expanded", "sidebar-collections"]) {
      localStorage.setItem(`tn:v1:${kind}:${USER_A}:ws1`, "[]");
      localStorage.setItem(`tn:v1:${kind}:${USER_B}:ws1`, "[]");
    }

    await wipeUser(USER_A);

    expect(persistenceClose).toHaveBeenCalledTimes(1);
    const names = (await indexedDB.databases()).map((d) => d.name);
    expect(names).not.toContain(userDbName(USER_A));
    expect(names).not.toContain(docName(USER_A, "p1"));
    expect(names).toContain(userDbName(USER_B));
    expect(localStorage.getItem(`tn:v1:recents:${USER_A}`)).toBeNull();
    expect(localStorage.getItem(`tn:v1:recents:${USER_B}`)).toBe("[]");
    for (const kind of ["sidebar-expanded", "sidebar-collections"]) {
      expect(localStorage.getItem(`tn:v1:${kind}:${USER_A}:ws1`)).toBeNull();
      expect(localStorage.getItem(`tn:v1:${kind}:${USER_B}:ws1`)).toBe("[]");
    }
    expect(await cache.get({ userId: USER_B, path: "/api/v1/me" })).toEqual({ id: USER_B });
  });

  it("forced blocked deleteDatabase resolves after timer, logs error, and records pending-wipe", async () => {
    vi.useFakeTimers();
    try {
      const logger = { error: vi.fn() };
      const fakeIdb = {
        deleteDatabase: vi.fn(() => {
          const req: Record<string, unknown> = {};
          queueMicrotask(() => {
            const onblocked = req.onblocked as (() => void) | undefined;
            onblocked?.();
          });
          return req as unknown as IDBOpenDBRequest;
        }),
        databases: vi.fn(async () => []),
      } as unknown as IDBFactory;

      const promise = wipeUser(USER_A, { idb: fakeIdb, logger });
      await vi.advanceTimersByTimeAsync(BLOCKED_WIPE_TIMEOUT_MS);
      await promise;

      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining(userDbName(USER_A)),
      );
      expect(JSON.parse(localStorage.getItem(PENDING_WIPE_KEY) ?? "[]")).toContain(
        userDbName(USER_A),
      );

      // Retry succeeds when no longer blocked
      const clearIdb = {
        deleteDatabase: vi.fn(() => {
          const req: Record<string, unknown> = {};
          queueMicrotask(() => (req.onsuccess as (() => void) | undefined)?.());
          return req as unknown as IDBOpenDBRequest;
        }),
      } as unknown as IDBFactory;
      await retryPendingWipes({ idb: clearIdb, logger });
      expect(localStorage.getItem(PENDING_WIPE_KEY)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("createAccountLostHandler and 401 ACCOUNT_NOT_SIGNED_IN each wipe the user once", async () => {
    const cache = createReadCache();
    await cache.put({ userId: USER_A, path: "/api/v1/me" }, { id: USER_A });
    await createAccountLostHandler()(USER_A);
    expect(await cache.has(USER_A, "/api/v1/me")).toBe(false);

    await cache.put({ userId: USER_A, path: "/api/v1/me" }, { id: USER_A });
    const accounts = createAccountDirectory(async () => ({ accounts: [makeAccount(0, USER_A)] }));
    await accounts.refresh();
    const client = createApiClient({
      accounts,
      fetch: async () =>
        jsonResponse({ error: { code: "ACCOUNT_NOT_SIGNED_IN", message: "Signed out" } }, 401),
    });

    await expect(client.get("/api/v1/me", z.unknown(), { account: 0 })).rejects.toMatchObject({
      status: 401,
      code: "ACCOUNT_NOT_SIGNED_IN",
    });
    expect((await indexedDB.databases()).map((d) => d.name)).not.toContain(userDbName(USER_A));
  });

  it("probeWorkspaceAccess wipes w1 only when cached 200 and probe returns 404, keeping w2", async () => {
    const cache = createReadCache();
    await cache.put({ userId: USER_A, path: `/api/v1/workspaces/${W1}` }, {
      workspace: { id: W1, slug: "w1", name: "W1", kind: "team", role: "member" },
      teams: [],
    });
    const db = await openUserDb(USER_A);
    await db.add("outbox", {
      v: 1,
      userId: USER_A,
      workspaceId: W1,
      accountIndex: 0,
      clientMutationId: "m1",
      kind: "database.patchRow",
      method: "PATCH",
      path: `/api/v1/workspaces/${W1}/rows/r1`,
      body: { props: {} },
      baseVersion: 1,
      createdAt: "2026-12-09T10:00:00.000Z",
    });
    await db.add("outbox", {
      v: 1,
      userId: USER_A,
      workspaceId: W2,
      accountIndex: 0,
      clientMutationId: "m2",
      kind: "database.patchRow",
      method: "PATCH",
      path: `/api/v1/workspaces/${W2}/rows/r2`,
      body: { props: {} },
      baseVersion: 1,
      createdAt: "2026-12-09T10:00:00.000Z",
    });

    const accounts = createAccountDirectory(async () => ({ accounts: [makeAccount(0, USER_A)] }));
    await accounts.refresh();

    const probedPaths: string[] = [];
    let fetchMode: "404" | "network" = "404";
    const client = createApiClient({
      accounts,
      fetch: async (input) => {
        probedPaths.push(String(input));
        if (fetchMode === "network") throw new TypeError("Offline");
        return jsonResponse({ error: { code: "NOT_FOUND", message: "No workspace" } }, 404);
      },
    });
    client.setReadCache(cache);

    await probeWorkspaceAccess(USER_A, W1, { client, accounts });
    expect(probedPaths).toEqual([`/api/v1/workspaces/${W1}`]);
    const remainingOutbox = await db.getAll("outbox");
    expect(remainingOutbox.map((i) => i.workspaceId)).toEqual([W2]);

    // Probe 404 with no cached 200 -> no wipe
    await cache.put({ userId: USER_A, path: `/api/v1/workspaces/${W2}/pages/p2` }, { id: "p2" });
    await probeWorkspaceAccess(USER_A, W2, { client, accounts });
    expect((await db.getAll("outbox")).map((i) => i.workspaceId)).toEqual([W2]);

    // Probe network error with cached 200 -> no wipe
    await cache.put({ userId: USER_A, path: `/api/v1/workspaces/${W2}` }, {
      workspace: { id: W2, slug: "w2", name: "W2", kind: "team", role: "member" },
      teams: [],
    });
    fetchMode = "network";
    await probeWorkspaceAccess(USER_A, W2, { client, accounts });
    expect((await db.getAll("outbox")).map((i) => i.workspaceId)).toEqual([W2]);
  });

  it("wipeWorkspace removes docs DBs for the wiped workspace", async () => {
    const db = await openUserDb(USER_A);
    const d1 = docName(USER_A, "p1");
    await db.put(
      "docs",
      {
        v: 1,
        docName: d1,
        workspaceId: W1,
        pending: false,
        updatedAt: "2026-12-09T10:00:00.000Z",
      },
      "p1",
    );
    await new Promise<void>((resolve) => {
      const req = indexedDB.open(d1, 1);
      req.onsuccess = () => {
        req.result.close();
        resolve();
      };
    });
    await wipeWorkspace(USER_A, W1);
    expect((await indexedDB.databases()).map((d) => d.name)).not.toContain(d1);
  });
});

describe("wipeUser localStorage keys", () => {
  it("removes every tn:v1 key of that user, known or not, and keeps the other user's", async () => {
    const keysOf = (user: UserId): string[] => [
      `tn:v1:recents:${user}`,
      `tn:v1:theme-pending:${user}`,
      `tn:v1:sidebar-expanded:${user}:${W1}`,
      `tn:v1:sidebar-collections:${user}:${W1}`,
      `tn:v1:sidebar-sections:${user}:${W1}`,
      `tn:v1:future:${user}:x`,
    ];
    for (const key of [...keysOf(USER_A), ...keysOf(USER_B), "tn:v1:theme"]) localStorage.setItem(key, "1");

    lockUser(USER_A, "a@test.local");

    await wipeUser(USER_A);

    expect(isLocked(USER_A)).toBe(false);
    const left = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));
    expect(left.sort()).toEqual([...keysOf(USER_B), "tn:v1:theme"].sort());
  });
});
