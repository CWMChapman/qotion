import {
  ACCOUNT_HEADER,
  USER_HEADER,
  UserId,
  type DeviceAccount,
} from "@tn/core/contracts";
import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAccountDirectory } from "./accounts.ts";
import { createApiClient, type ResponseSchema } from "./client.ts";
import { ApiError } from "./errors.ts";
import { isServerReachable, resetConnectivity } from "../offline/connectivity.ts";
import { OFFLINE_NOT_CACHED } from "../offline/errors.ts";
import type { ReadCache } from "./read-cache.ts";
import { openUserDb } from "../offline/db.ts";
import { userDbName } from "../offline/keys.ts";
import { isLocked, unlockUser } from "../offline/sessionLock.ts";

const USER_A = UserId.parse("01950000-0000-7000-8000-00000000000a");
const USER_B = UserId.parse("01950000-0000-7000-8000-00000000000b");
const USER_UNKNOWN = UserId.parse("01950000-0000-7000-8000-0000000000ff");

const PayloadSchema: ResponseSchema<{ ok: boolean; who: string }> = {
  parse(data: unknown) {
    if (
      typeof data !== "object" ||
      data === null ||
      typeof (data as { ok?: unknown }).ok !== "boolean" ||
      typeof (data as { who?: unknown }).who !== "string"
    ) {
      throw new Error("Invalid payload");
    }
    return data as { ok: boolean; who: string };
  },
};

const UndefinedSchema: ResponseSchema<undefined> = {
  parse(data: unknown) {
    if (data !== undefined) {
      throw new Error("Expected undefined");
    }
    return undefined;
  },
};

function makeAccount(index: number, userId: UserId): DeviceAccount {
  return {
    index,
    userId,
    email: `user-${index}@example.com`,
    name: `User ${index}`,
    image: null,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createMemoryCache(): {
  cache: ReadCache;
  putSpy: ReturnType<typeof vi.fn>;
  getSpy: ReturnType<typeof vi.fn>;
} {
  const store = new Map<string, unknown>();
  const keyStr = (key: { userId: UserId; path: string }) => `${key.userId}::${key.path}`;
  const getSpy = vi.fn(async (key: { userId: UserId; path: string }) => store.get(keyStr(key)));
  const putSpy = vi.fn(async (key: { userId: UserId; path: string }, value: unknown) => {
    store.set(keyStr(key), value);
  });
  return {
    cache: { get: getSpy, put: putSpy },
    putSpy,
    getSpy,
  };
}

describe("createApiClient", () => {
  afterEach(() => resetConnectivity());

  it("sends x-tn-account and x-tn-user headers", async () => {
    const accounts = createAccountDirectory(async () => ({
      accounts: [makeAccount(0, USER_A)],
    }));
    const calls: Array<{ url: string; headers: Headers }> = [];
    const fetchMock: typeof globalThis.fetch = async (input, init) => {
      calls.push({ url: String(input), headers: new Headers(init?.headers) });
      return jsonResponse({ ok: true, who: "ada" });
    };

    const client = createApiClient({ fetch: fetchMock, accounts });
    const result = await client.get("/api/v1/me", PayloadSchema, { account: 0 });

    expect(result).toEqual({ ok: true, who: "ada" });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.headers.get(ACCOUNT_HEADER)).toBe("0");
    expect(calls[0]?.headers.get(USER_HEADER)).toBe(USER_A);
  });

  it("refreshes on 409 ACCOUNT_MISMATCH, calls onAccountMoved, and retries once", async () => {
    let directoryAccounts = [makeAccount(0, USER_A), makeAccount(1, USER_B)];
    const accounts = createAccountDirectory(async () => ({ accounts: directoryAccounts }));
    await accounts.refresh();

    const movedSpy = vi.fn();
    const lostSpy = vi.fn();
    const sentAccounts: Array<string | null> = [];
    let attempt = 0;

    const fetchMock: typeof globalThis.fetch = async (_input, init) => {
      const headers = new Headers(init?.headers);
      sentAccounts.push(headers.get(ACCOUNT_HEADER));
      attempt += 1;
      if (attempt === 1) {
        // Account 0 signed out on server, so USER_A shifted from 0 -> 1.
        directoryAccounts = [makeAccount(0, USER_B), makeAccount(1, USER_A)];
        return jsonResponse(
          { error: { code: "ACCOUNT_MISMATCH", message: "Account moved" } },
          409,
        );
      }
      return jsonResponse({ ok: true, who: "moved" });
    };

    const client = createApiClient({
      fetch: fetchMock,
      accounts,
      onAccountMoved: movedSpy,
      onAccountLost: lostSpy,
    });

    const result = await client.get("/api/v1/me", PayloadSchema, { account: 0 });

    expect(result).toEqual({ ok: true, who: "moved" });
    expect(sentAccounts).toEqual(["0", "1"]);
    expect(movedSpy).toHaveBeenCalledTimes(1);
    expect(movedSpy).toHaveBeenCalledWith(0, 1);
    expect(lostSpy).not.toHaveBeenCalled();
  });

  it("calls onAccountLost and throws ApiError when user is gone after 409 ACCOUNT_MISMATCH", async () => {
    let directoryAccounts = [makeAccount(0, USER_A), makeAccount(1, USER_B)];
    const accounts = createAccountDirectory(async () => ({ accounts: directoryAccounts }));
    await accounts.refresh();

    const movedSpy = vi.fn();
    const lostSpy = vi.fn();

    const fetchMock: typeof globalThis.fetch = async () => {
      directoryAccounts = [makeAccount(0, USER_B)];
      return jsonResponse(
        { error: { code: "ACCOUNT_MISMATCH", message: "Account signed out", requestId: "req-1" } },
        409,
      );
    };

    const client = createApiClient({
      fetch: fetchMock,
      accounts,
      onAccountMoved: movedSpy,
      onAccountLost: lostSpy,
    });

    await expect(client.get("/api/v1/me", PayloadSchema, { account: 0 })).rejects.toMatchObject({
      name: "ApiError",
      code: "ACCOUNT_MISMATCH",
      status: 409,
      requestId: "req-1",
    });
    expect(lostSpy).toHaveBeenCalledTimes(1);
    expect(lostSpy).toHaveBeenCalledWith(USER_A);
    expect(movedSpy).not.toHaveBeenCalled();
  });

  it("a bodiless non-GET send still sends application/json and {} (the server requires JSON)", async () => {
    const accounts = createAccountDirectory(async () => ({ accounts: [makeAccount(0, USER_A)] }));
    const seen: Array<{ method: string | undefined; contentType: string | null; body: unknown }> = [];
    const fetchMock: typeof globalThis.fetch = async (_input, init) => {
      seen.push({
        method: init?.method,
        contentType: new Headers(init?.headers).get("content-type"),
        body: init?.body,
      });
      return new Response(null, { status: 204 });
    };
    const client = createApiClient({ fetch: fetchMock, accounts });
    await client.send("DELETE", "/api/v1/x", undefined, UndefinedSchema, { account: 0, userId: USER_A });
    await client.send("POST", "/api/v1/y", { a: 1 }, UndefinedSchema, { account: 0, userId: USER_A });
    expect(seen).toEqual([
      { method: "DELETE", contentType: "application/json", body: "{}" },
      { method: "POST", contentType: "application/json", body: '{"a":1}' },
    ]);
  });

  it("parses error response body into ApiError and handles 204 as undefined", async () => {
    const accounts = createAccountDirectory(async () => ({
      accounts: [makeAccount(0, USER_A)],
    }));
    let mode: "error" | "no-content" = "error";

    const fetchMock: typeof globalThis.fetch = async () => {
      if (mode === "error") {
        return jsonResponse(
          {
            error: {
              code: "FORBIDDEN",
              message: "No access",
              requestId: "req-403",
            },
          },
          403,
        );
      }
      return new Response(null, { status: 204 });
    };

    const client = createApiClient({ fetch: fetchMock, accounts });

    await expect(client.get("/api/v1/secret", PayloadSchema, { account: 0 })).rejects.toEqual(
      new ApiError("FORBIDDEN", "No access", { status: 403, requestId: "req-403" }),
    );

    mode = "no-content";
    const res = await client.send("POST", "/api/v1/me/sign-out", undefined, UndefinedSchema, {
      account: 0,
      userId: USER_A,
    });
    expect(res).toBeUndefined();
  });

  it("uses per-user read cache on TypeError, isolates accounts, and throws NETWORK when uncached", async () => {
    const accounts = createAccountDirectory(async () => ({
      accounts: [makeAccount(0, USER_A), makeAccount(1, USER_B)],
    }));
    await accounts.refresh();

    let offline = false;
    const fetchMock: typeof globalThis.fetch = async () => {
      if (offline) {
        throw new TypeError("Failed to fetch");
      }
      return jsonResponse({ ok: true, who: "user-a" });
    };

    const client = createApiClient({ fetch: fetchMock, accounts });
    const { cache, putSpy, getSpy } = createMemoryCache();
    client.setReadCache(cache);

    // 1. Success populates cache keyed by { userId: USER_A, path }
    const fresh = await client.get("/api/v1/workspaces", PayloadSchema, { account: 0 });
    expect(fresh).toEqual({ ok: true, who: "user-a" });
    expect(putSpy).toHaveBeenCalledWith(
      { userId: USER_A, path: "/api/v1/workspaces" },
      { ok: true, who: "user-a" },
    );

    // 2. Offline TypeError serves parsed cached value for account 0
    offline = true;
    const cached = await client.get("/api/v1/workspaces", PayloadSchema, { account: 0 });
    expect(cached).toEqual({ ok: true, who: "user-a" });
    await expect(client.get("/api/v1/workspaces", PayloadSchema, { account: 0, fresh: true })).rejects.toMatchObject({ code: "NETWORK" });
    expect(getSpy).toHaveBeenCalledWith({ userId: USER_A, path: "/api/v1/workspaces" });

    // 3. Account 1 (USER_B) never reads account 0's entry -> throws OfflineError("OFFLINE_NOT_CACHED")
    await expect(
      client.get("/api/v1/workspaces", PayloadSchema, { account: 1 }),
    ).rejects.toMatchObject({
      name: "OfflineError",
      code: OFFLINE_NOT_CACHED,
    });

    // 4. Without cache, TypeError -> ApiError("NETWORK")
    client.setReadCache(null);
    await expect(
      client.get("/api/v1/workspaces", PayloadSchema, { account: 0 }),
    ).rejects.toMatchObject({
      name: "ApiError",
      code: "NETWORK",
      status: 0,
    });
  });

  it("treats a 502 as unreachable: a GET reads the cache, a POST throws NETWORK", async () => {
    const accounts = createAccountDirectory(async () => ({ accounts: [makeAccount(0, USER_A)] }));
    await accounts.refresh();
    let down = false;
    const client = createApiClient({
      accounts,
      fetch: async () =>
        down ? new Response("<h1>502</h1>", { status: 502, statusText: "Bad Gateway" }) : jsonResponse({ ok: true, who: "a" }),
    });
    client.setReadCache(createMemoryCache().cache);
    await client.get("/api/v1/x", PayloadSchema, { account: 0 });

    down = true;
    await expect(client.get("/api/v1/x", PayloadSchema, { account: 0 })).resolves.toEqual({ ok: true, who: "a" });
    await expect(client.get("/api/v1/y", PayloadSchema, { account: 0 })).rejects.toMatchObject({
      code: OFFLINE_NOT_CACHED,
    });
    const unreachable = { code: "NETWORK", status: 0, message: "Can't reach the server. Try again." };
    await expect(
      client.send("POST", "/api/v1/x", {}, PayloadSchema, { account: 0, userId: USER_A }),
    ).rejects.toMatchObject(unreachable);
    await expect(client.sendUnpinned("POST", "/api/v1/x", {}, PayloadSchema)).rejects.toMatchObject(unreachable);
    expect(isServerReachable()).toBe(false);
  });

  it("keeps a 500 as the server's own error, not NETWORK", async () => {
    const accounts = createAccountDirectory(async () => ({ accounts: [makeAccount(0, USER_A)] }));
    const body = { error: { code: "INTERNAL", message: "Something broke", requestId: "r1" } };
    const client = createApiClient({ accounts, fetch: async () => jsonResponse(body, 500) });
    await expect(client.sendUnpinned("POST", "/api/v1/x", {}, PayloadSchema)).rejects.toMatchObject({
      code: "INTERNAL",
      status: 500,
    });
  });

  it("indexFor returns current index after sign-out shift and null for unknown user", async () => {
    let directoryAccounts = [makeAccount(0, USER_A), makeAccount(1, USER_B)];
    const accounts = createAccountDirectory(async () => ({ accounts: directoryAccounts }));
    await accounts.refresh();

    expect(accounts.indexFor(USER_A)).toBe(0);
    expect(accounts.indexFor(USER_B)).toBe(1);
    expect(accounts.indexFor(USER_UNKNOWN)).toBeNull();

    // Sign-out of USER_A shifts USER_B to index 0
    directoryAccounts = [makeAccount(0, USER_B)];
    await accounts.refresh();

    expect(accounts.indexFor(USER_A)).toBeNull();
    expect(accounts.indexFor(USER_B)).toBe(0);
    expect(accounts.userIdFor(0)).toBe(USER_B);
    expect(accounts.userIdFor(1)).toBeNull();
  });

  describe("session lock", () => {
    afterEach(async () => {
      unlockUser(USER_A);
      vi.unstubAllGlobals();
      // A leftover database would hide a later test's wipe.
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.deleteDatabase(userDbName(USER_A));
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
      });
    });

    it("401 ACCOUNT_NOT_SIGNED_IN locks the user and keeps their data", async () => {
      const map = new Map<string, string>();
      vi.stubGlobal("localStorage", {
        getItem: (k: string) => map.get(k) ?? null,
        setItem: (k: string, v: string) => void map.set(k, v),
        removeItem: (k: string) => void map.delete(k),
      });
      (await openUserDb(USER_A)).close();
      const client = createApiClient({
        accounts: createAccountDirectory(async () => ({ accounts: [makeAccount(0, USER_A)] })),
        fetch: async () => jsonResponse({ error: { code: "ACCOUNT_NOT_SIGNED_IN", message: "Signed out" } }, 401),
      });
      await expect(
        client.send("PATCH", "/api/v1/x", {}, PayloadSchema, { account: 0, userId: USER_A }),
      ).rejects.toMatchObject({ status: 401, code: "ACCOUNT_NOT_SIGNED_IN" });
      expect(isLocked(USER_A)).toBe(true);
      expect((await indexedDB.databases()).map((d) => d.name)).toContain(userDbName(USER_A));
    });
  });

  describe("pinning", () => {
    const seenHeaders = (): { headers: Array<Headers>; fetch: typeof globalThis.fetch } => {
      const headers: Headers[] = [];
      return {
        headers,
        fetch: async (_input, init) => {
          headers.push(new Headers(init?.headers));
          return jsonResponse({ ok: true, who: "x" });
        },
      };
    };

    it("send pins the caller's userId, not the directory's user at that index", async () => {
      // The directory already shifted: index 0 is B now, but the caller means A.
      const accounts = createAccountDirectory(async () => ({ accounts: [makeAccount(0, USER_B), makeAccount(1, USER_A)] }));
      await accounts.refresh();
      const seen = seenHeaders();
      const client = createApiClient({ fetch: seen.fetch, accounts });
      await client.send("POST", "/api/v1/x", {}, PayloadSchema, { account: 0, userId: USER_A });
      expect(seen.headers[0]?.get(ACCOUNT_HEADER)).toBe("0");
      expect(seen.headers[0]?.get(USER_HEADER)).toBe(USER_A);
    });

    it("get with a userId pins it; without one it falls back to the directory", async () => {
      const accounts = createAccountDirectory(async () => ({ accounts: [makeAccount(0, USER_B)] }));
      await accounts.refresh();
      const seen = seenHeaders();
      const client = createApiClient({ fetch: seen.fetch, accounts });
      await client.get("/api/v1/x", PayloadSchema, { account: 0, userId: USER_A });
      await client.get("/api/v1/x", PayloadSchema, { account: 0 });
      expect(seen.headers.map((h) => h.get(USER_HEADER))).toEqual([USER_A, USER_B]);
    });

    it("sendUnpinned and getUnpinned send no pin headers and never touch the directory", async () => {
      const refresh = vi.fn(async () => ({ accounts: [] }));
      const accounts = createAccountDirectory(refresh);
      const seen = seenHeaders();
      const client = createApiClient({ fetch: seen.fetch, accounts });
      await client.sendUnpinned("POST", "/api/v1/accounts/google", { next: "/" }, PayloadSchema);
      await client.getUnpinned("/api/v1/meta", PayloadSchema);
      for (const h of seen.headers) {
        expect(h.get(ACCOUNT_HEADER)).toBeNull();
        expect(h.get(USER_HEADER)).toBeNull();
      }
      expect(seen.headers[0]?.get("content-type")).toBe("application/json");
      expect(refresh).not.toHaveBeenCalled();
    });

    it("send without a userId is a type error", () => {
      const client = createApiClient({ fetch: async () => jsonResponse({}), accounts: createAccountDirectory(async () => ({ accounts: [] })) });
      // @ts-expect-error -- a session route must say which user it acts as
      const call = () => client.send("POST", "/api/v1/x", {}, PayloadSchema, { account: 0 });
      expect(typeof call).toBe("function");
    });
  });
});
