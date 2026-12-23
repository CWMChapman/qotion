import "fake-indexeddb/auto";
import { CollectionId, PropertyId, RowId, UserId, WorkspaceId, type DeviceAccount } from "@tn/core/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createAccountDirectory } from "../api/accounts.ts";
import { createApiClient } from "../api/client.ts";
import {
  ACCOUNTS_STORAGE_KEY,
  loadOfflineAccounts,
  resolveOfflineUserId,
  saveOfflineAccounts,
} from "./accounts.ts";
import { closeUserResources, openUserDb } from "./db.ts";
import { OFFLINE_NOT_CACHED, OfflineError } from "./errors.ts";
import { canonicalCacheKey, createReadCache, installReadCache, isCacheablePath } from "./read-cache.ts";

const USER_A = UserId.parse("01950000-0000-7000-8000-00000000000a");
const W1 = WorkspaceId.parse("01950000-0000-7000-8000-000000000011");
const COL_C = CollectionId.parse("01950000-0000-7000-8000-000000000021");
const ROW_R = RowId.parse("01950000-0000-7000-8000-000000000031");
const PROP_CB = PropertyId.parse("01950000-0000-7000-8000-000000000041");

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

const AnyObj = z.record(z.string(), z.unknown());

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makeAccount(index: number, userId: UserId): DeviceAccount {
  return { index, userId, email: `u${index}@example.com`, name: `User ${index}`, image: null };
}

beforeEach(async () => {
  vi.stubGlobal("localStorage", fakeStorage());
  await closeUserResources(USER_A);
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

describe("read-cache", () => {
  it("matches only allowlisted paths and canonicalizes query order", () => {
    expect(isCacheablePath("/api/v1/me")).toBe(true);
    expect(isCacheablePath("/api/v1/me/prefs")).toBe(true);
    expect(isCacheablePath("/api/v1/workspaces")).toBe(true);
    expect(isCacheablePath(`/api/v1/workspaces/${W1}`)).toBe(true);
    expect(isCacheablePath(`/api/v1/workspaces/${W1}/pages/tree`)).toBe(true);
    expect(isCacheablePath(`/api/v1/workspaces/${W1}/pages/p1`)).toBe(true);
    expect(isCacheablePath(`/api/v1/workspaces/${W1}/collections/c1?viewId=v1`)).toBe(true);
    expect(isCacheablePath(`/api/v1/workspaces/${W1}/collections/c1/rows?cursor=a&ids=1`)).toBe(true);
    expect(isCacheablePath(`/api/v1/workspaces/${W1}/search`)).toBe(false);
    expect(isCacheablePath("/api/v1/accounts")).toBe(false);
    expect(isCacheablePath("/api/v1/meta")).toBe(false);
    expect(isCacheablePath(`/api/v1/workspaces/${W1}/collections/c1/rows/r1`)).toBe(false);
    expect(canonicalCacheKey("/api/v1/workspaces/w1/collections/c1/rows?b=2&a=1#frag")).toBe(
      "/api/v1/workspaces/w1/collections/c1/rows?a=1&b=2",
    );
  });

  it("caches allowlisted GETs with workspaceId, skips non-allowlisted, serves offline, drops on 404", async () => {
    const accounts = createAccountDirectory(async () => ({ accounts: [makeAccount(0, USER_A)] }));
    await accounts.refresh();

    let mode: "ok" | "offline" | "404" = "ok";
    const fetchMock: typeof globalThis.fetch = async (input) => {
      const url = String(input);
      if (mode === "offline") throw new TypeError("Failed to fetch");
      if (mode === "404") {
        return jsonResponse({ error: { code: "NOT_FOUND", message: "Gone" } }, 404);
      }
      if (url === "/api/v1/me") return jsonResponse({ id: USER_A });
      if (url === "/api/v1/workspaces/w1/pages/p1") return jsonResponse({ id: "p1", title: "Doc" });
      if (url === "/api/v1/workspaces/w1/search") return jsonResponse({ items: [] });
      if (url === "/api/v1/accounts") return jsonResponse({ accounts: [] });
      return jsonResponse({ ok: true });
    };

    const client = createApiClient({ fetch: fetchMock, accounts });
    const cache = createReadCache({ now: () => "2026-12-09T10:00:00.000Z" });
    client.setReadCache(cache);

    await client.get("/api/v1/workspaces/w1/pages/p1", AnyObj, { account: 0 });
    await client.get("/api/v1/me", AnyObj, { account: 0 });
    await client.get("/api/v1/workspaces/w1/search", AnyObj, { account: 0 });
    await client.get("/api/v1/accounts", AnyObj, { account: 0 });

    const db = await openUserDb(USER_A);
    const pageRow = await db.get("responses", "/api/v1/workspaces/w1/pages/p1");
    const meRow = await db.get("responses", "/api/v1/me");
    expect(pageRow?.workspaceId).toBe("w1");
    expect(meRow?.workspaceId).toBeNull();
    expect(await db.get("responses", "/api/v1/workspaces/w1/search")).toBeUndefined();
    expect(await db.get("responses", "/api/v1/accounts")).toBeUndefined();

    mode = "offline";
    expect(await client.get("/api/v1/workspaces/w1/pages/p1", AnyObj, { account: 0 })).toEqual({
      id: "p1",
      title: "Doc",
    });
    await expect(
      client.get("/api/v1/workspaces/w1/pages/uncached", AnyObj, { account: 0 }),
    ).rejects.toThrowError(OfflineError);
    await expect(
      client.get("/api/v1/workspaces/w1/pages/uncached", AnyObj, { account: 0 }),
    ).rejects.toMatchObject({ code: OFFLINE_NOT_CACHED });

    mode = "404";
    await expect(
      client.get("/api/v1/workspaces/w1/pages/p1", AnyObj, { account: 0 }),
    ).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });
    expect(await cache.has(USER_A, "/api/v1/workspaces/w1/pages/p1")).toBe(false);
  });

  it("overlays pending outbox row-patch items on cached rows pages without touching bundles", async () => {
    const cache = createReadCache({ now: () => "2026-12-09T10:00:00.000Z" });
    const rowsPath = `/api/v1/workspaces/${W1}/collections/${COL_C}/rows`;
    const bundlePath = `/api/v1/workspaces/${W1}/collections/${COL_C}`;
    const rowsBody = {
      rows: [
        {
          id: ROW_R,
          collectionId: COL_C,
          title: "Row R",
          props: { [PROP_CB]: false },
          position: "a0",
          version: 3,
          createdAt: "2026-12-09T09:00:00.000Z",
          createdBy: USER_A,
          updatedAt: "2026-12-09T09:00:00.000Z",
          updatedBy: USER_A,
        },
      ],
      nextCursor: null,
      truncated: false,
    };
    const bundleBody = { id: COL_C, title: "Tasks", views: [] };

    await cache.put({ userId: USER_A, path: rowsPath }, rowsBody);
    await cache.put({ userId: USER_A, path: bundlePath }, bundleBody);

    const db = await openUserDb(USER_A);
    await db.add("outbox", {
      v: 1,
      userId: USER_A,
      workspaceId: W1,
      accountIndex: 0,
      clientMutationId: "m1",
      kind: "database.patchRow",
      method: "PATCH",
      path: `/api/v1/workspaces/${W1}/rows/${ROW_R}`,
      body: { props: { [PROP_CB]: true } },
      baseVersion: 3,
      createdAt: "2026-12-09T10:01:00.000Z",
    });

    expect(await cache.get({ userId: USER_A, path: rowsPath })).toEqual({
      ...rowsBody,
      rows: [{ ...rowsBody.rows[0], props: { [PROP_CB]: true } }],
    });
    expect(await cache.get({ userId: USER_A, path: bundlePath })).toEqual(bundleBody);
  });

  it("persists and resolves offline accounts without emails/tokens", () => {
    saveOfflineAccounts([makeAccount(0, USER_A)]);
    expect(loadOfflineAccounts()).toEqual([{ index: 0, userId: USER_A, name: "User 0" }]);
    expect(resolveOfflineUserId(0)).toBe(USER_A);
    expect(resolveOfflineUserId(1)).toBeNull();
    localStorage.setItem(ACCOUNTS_STORAGE_KEY, "{bad json");
    expect(loadOfflineAccounts()).toEqual([]);
  });
});

describe("installReadCache", () => {
  it("registers a cache when IndexedDB exists and skips otherwise", () => {
    const setReadCache = vi.fn();
    expect(installReadCache({ setReadCache }, true)).toBe(true);
    expect(setReadCache).toHaveBeenCalledTimes(1);
    expect(installReadCache({ setReadCache }, false)).toBe(false);
    expect(setReadCache).toHaveBeenCalledTimes(1);
  });
});
