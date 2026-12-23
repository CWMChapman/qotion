import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import { UserId } from "@tn/core/contracts";
import { USER_DB_VERSION, USER_STORES, UserWipedError, closeUserResources, getUserDb, isUserWiped, openUserDb, registerUserResource } from "./db.ts";
import { docName, userDbName } from "./keys.ts";

const userA = UserId.parse("01950000-0000-7000-8000-00000000000a");
const userB = UserId.parse("01950000-0000-7000-8000-00000000000b");

describe("openUserDb", () => {
  it("opens one database per user, named tn:v1:<userId>, with the four stores", async () => {
    const a = await openUserDb(userA);
    const b = await openUserDb(userB);
    expect(a.name).toBe(`tn:v1:${userA}`);
    expect(b.name).toBe(`tn:v1:${userB}`);
    expect(a.name).not.toBe(b.name);
    expect(a.version).toBe(USER_DB_VERSION);
    expect([...a.objectStoreNames].sort()).toEqual([...USER_STORES].sort());
    await closeUserResources(userA);
    await closeUserResources(userB);
  });

  it("round-trips a value and keeps the outbox in FIFO key order", async () => {
    const db = await openUserDb(userA);
    const item = {
      v: 1 as const,
      userId: userA,
      workspaceId: "01950000-0000-7000-8000-000000000011" as never,
      accountIndex: 0,
      clientMutationId: "m1",
      kind: "database.patchRow",
      method: "PATCH" as const,
      path: "/api/v1/workspaces/w1/rows/r1",
      body: { props: {} },
      baseVersion: null,
      createdAt: "2026-12-09T10:00:00.000Z",
    };
    const first = await db.add("outbox", item);
    const second = await db.add("outbox", { ...item, clientMutationId: "m2" });
    expect(second).toBeGreaterThan(first);
    expect((await db.getAll("outbox")).map((i) => i.clientMutationId)).toEqual(["m1", "m2"]);
    await closeUserResources(userA);
  });
});

describe("getUserDb", () => {
  it("reopens after another tab's upgrade closed the shared handle", async () => {
    const first = await getUserDb(userB);
    const upgraded = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open(userDbName(userB), USER_DB_VERSION + 1);
      request.onsuccess = () => resolve(request.result);
    });
    upgraded.close();
    await expect(first.get("responses", "x")).rejects.toThrow();
    // The version moved on, so reset the database before the fresh open.
    await new Promise((resolve) => (indexedDB.deleteDatabase(userDbName(userB)).onsuccess = resolve));
    await expect((await getUserDb(userB)).get("responses", "x")).resolves.toBeUndefined();
    await closeUserResources(userB);
  });

  it("drops a cached handle that has closed, and concurrent callers share the reopen", async () => {
    const first = await getUserDb(userA);
    first.close();
    const [a, b] = await Promise.all([getUserDb(userA), getUserDb(userA)]);
    expect(a).not.toBe(first);
    expect(a).toBe(b);
    await expect(a.get("responses", "x")).resolves.toBeUndefined();
    await closeUserResources(userA);
  });

  it("marks the user wiped when another tab deletes the database", async () => {
    const userC = UserId.parse("01950000-0000-7000-8000-00000000000c");
    await getUserDb(userC);
    await new Promise((resolve) => (indexedDB.deleteDatabase(userDbName(userC)).onsuccess = resolve));
    expect(isUserWiped(userC)).toBe(true);
    await expect(getUserDb(userC)).rejects.toBeInstanceOf(UserWipedError);
    await closeUserResources(userC);
  });
});

describe("user resource registry", () => {
  it("closeUserResources calls every registered closer once and closes the database", async () => {
    const db = await openUserDb(userA);
    const flusher = vi.fn();
    const persistence = vi.fn(async () => {});
    registerUserResource(userA, flusher);
    registerUserResource(userA, persistence);
    const otherUser = vi.fn();
    registerUserResource(userB, otherUser);

    await closeUserResources(userA);
    await closeUserResources(userA);

    expect(flusher).toHaveBeenCalledTimes(1);
    expect(persistence).toHaveBeenCalledTimes(1);
    expect(otherUser).not.toHaveBeenCalled();
    await expect(db.get("responses", "x")).rejects.toThrow();
    await closeUserResources(userB);
    expect(otherUser).toHaveBeenCalledTimes(1);
  });

  it("an unregistered closer is not called, and one failing closer does not stop the others", async () => {
    const removed = vi.fn();
    const after = vi.fn();
    const unregister = registerUserResource(userA, removed);
    registerUserResource(userA, () => {
      throw new Error("boom");
    });
    registerUserResource(userA, after);
    unregister();

    await expect(closeUserResources(userA)).rejects.toBeInstanceOf(AggregateError);
    expect(removed).not.toHaveBeenCalled();
    expect(after).toHaveBeenCalledTimes(1);
  });
});

describe("keys", () => {
  it("builds versioned names", () => {
    expect(userDbName(userA)).toBe(`tn:v1:${userA}`);
    expect(docName(userA, "p1")).toBe(`tn:v1:${userA}:p1`);
  });
});
