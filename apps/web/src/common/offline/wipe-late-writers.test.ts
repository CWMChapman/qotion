import "fake-indexeddb/auto";
import { UserId, WorkspaceId } from "@tn/core/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { activateUser, closeUserResources, getUserDb, UserWipedError, type OutboxItem } from "./db.ts";
import { userDbName } from "./keys.ts";
import { enqueue } from "./outbox.ts";
import { getPending, setOutboxCount } from "./pending.ts";
import { createReadCache } from "./read-cache.ts";
import { saveOfflineAccounts } from "./accounts.ts";
import { wipeUser } from "./wipe.ts";

const USER = UserId.parse("01950000-0000-7000-8000-0000000000c1");
const WS = WorkspaceId.parse("01950000-0000-7000-8000-0000000000c2");

const storage = (): Storage => {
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
};

const item = (): OutboxItem => ({
  v: 1,
  userId: USER,
  workspaceId: WS,
  accountIndex: 0,
  clientMutationId: "m1",
  kind: "database.patchRow",
  method: "PATCH",
  path: `/api/v1/workspaces/${WS}/rows/r1`,
  body: {},
  baseVersion: null,
  createdAt: "2026-12-09T10:00:00.000Z",
});

const dbNames = async (): Promise<string[]> => (await indexedDB.databases()).map((d) => d.name ?? "");

beforeEach(() => {
  activateUser(USER);
});

afterEach(async () => {
  activateUser(USER);
  await closeUserResources(USER);
});

describe("late writers after wipeUser", () => {
  it("a read-cache put that lands after the wipe does not recreate or refill the database", async () => {
    const cache = createReadCache();
    await cache.put({ userId: USER, path: "/api/v1/me" }, { id: "first" });
    expect(await dbNames()).toContain(userDbName(USER));

    await wipeUser(USER, { storage: storage() });
    expect(await dbNames()).not.toContain(userDbName(USER));

    await cache.put({ userId: USER, path: "/api/v1/me" }, { id: "late" });
    expect(await cache.get({ userId: USER, path: "/api/v1/me" })).toBeUndefined();
    expect(await cache.has(USER, "/api/v1/me")).toBe(false);
    expect(await cache.cachedWorkspaceIds(USER)).toEqual([]);
    await cache.drop({ userId: USER, path: "/api/v1/me" });
    expect(await dbNames()).not.toContain(userDbName(USER));
  });

  it("an enqueue after the wipe rejects with UserWipedError and creates nothing", async () => {
    await wipeUser(USER, { storage: storage() });
    await expect(enqueue(item())).rejects.toBeInstanceOf(UserWipedError);
    expect(await dbNames()).not.toContain(userDbName(USER));
  });

  it("an open that is still in flight when the wipe starts is closed, so the delete is not blocked and nothing is left", async () => {
    const opening = getUserDb(USER);
    const settled = opening.then(
      () => "opened",
      (err: unknown) => (err instanceof UserWipedError ? "wiped" : "other"),
    );
    await wipeUser(USER, { storage: storage(), blockedTimeoutMs: 50 });
    expect(await settled).toBe("wiped");
    expect(await dbNames()).not.toContain(userDbName(USER));
  });

  it("deletes a database that an in-flight open created after the first delete pass", async () => {
    await getUserDb(USER);
    const real = indexedDB.deleteDatabase.bind(indexedDB);
    let recreated = false;
    const spy = vi.spyOn(indexedDB, "deleteDatabase").mockImplementation((name) => {
      const req = real(name);
      if (!recreated && name === userDbName(USER)) {
        recreated = true;
        // Simulates a writer that slipped past the guard: the database exists again right after the first delete.
        req.addEventListener("success", () => void indexedDB.open(name, 1).addEventListener("success", (e) => (e.target as IDBOpenDBRequest).result.close()));
      }
      return req;
    });
    try {
      await wipeUser(USER, { storage: storage() });
    } finally {
      spy.mockRestore();
    }
    expect(await dbNames()).not.toContain(userDbName(USER));
  });

  it("clears the signed-out user's pending counts and failed items from the indicator", async () => {
    setOutboxCount(USER, 3);
    expect(getPending().outbox).toBeGreaterThanOrEqual(3);
    await wipeUser(USER, { storage: storage() });
    expect(getPending().outbox).toBe(0);
  });

  it("the user may use the database again once the server lists them as signed in", async () => {
    await wipeUser(USER, { storage: storage() });
    await expect(getUserDb(USER)).rejects.toBeInstanceOf(UserWipedError);
    saveOfflineAccounts([{ index: 0, userId: USER, name: "U" }], storage());
    await expect(getUserDb(USER)).resolves.toBeDefined();
  });
});

describe("shared connection", () => {
  it("getUserDb returns one connection per user until the user's resources close", async () => {
    const first = await getUserDb(USER);
    expect(await getUserDb(USER)).toBe(first);
    await closeUserResources(USER);
    const second = await getUserDb(USER);
    expect(second).not.toBe(first);
  });

  it("outbox writes and read-cache puts open the database once", async () => {
    const open = vi.spyOn(indexedDB, "open");
    try {
      const cache = createReadCache();
      for (let i = 0; i < 5; i += 1) await cache.put({ userId: USER, path: "/api/v1/me" }, { i });
      for (let i = 0; i < 5; i += 1) await enqueue({ ...item(), clientMutationId: `m${i}` });
      expect(open.mock.calls.filter(([name]) => name === userDbName(USER))).toHaveLength(1);
    } finally {
      open.mockRestore();
    }
  });
});
