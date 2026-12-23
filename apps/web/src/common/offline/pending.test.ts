import "fake-indexeddb/auto";
import { UserId, WorkspaceId } from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import { closeUserResources, getUserDb } from "./db.ts";
import { pendingFor, setDocPending, setOutboxCount, storedPendingFor, waitForSynced } from "./pending.ts";

const ADA = UserId.parse("01950000-0000-7000-8000-0000000000a1");
const BOB = UserId.parse("01950000-0000-7000-8000-0000000000b2");
const CAT = UserId.parse("01950000-0000-7000-8000-0000000000c3");
const WS = WorkspaceId.parse("01950000-0000-7000-8000-000000000011");

describe("pending per user", () => {
  it("counts one user's outbox and docs, and waits until they are gone or the time is up", async () => {
    setOutboxCount(ADA, 2);
    setDocPending(ADA, "page-1", true);
    expect(pendingFor(ADA)).toBe(3);
    expect(pendingFor(BOB)).toBe(0);
    expect(await waitForSynced(ADA, 5)).toBe(false);

    const synced = waitForSynced(ADA, 1_000);
    setOutboxCount(ADA, 0);
    setDocPending(ADA, "page-1", false);
    expect(await synced).toBe(true);
  });
});

describe("storedPendingFor", () => {
  it("counts outbox rows plus docs still marked pending", async () => {
    const db = await getUserDb(ADA);
    await db.add("outbox", {
      v: 1,
      userId: ADA,
      workspaceId: WS,
      accountIndex: 0,
      clientMutationId: "m1",
      kind: "database.patchRow",
      method: "PATCH",
      path: "/api/v1/workspaces/w1/rows/r1",
      body: {},
      baseVersion: null,
      createdAt: "2026-12-09T10:00:00.000Z",
    });
    const doc = { v: 1 as const, workspaceId: WS, updatedAt: "2026-12-09T10:00:00.000Z" };
    await db.put("docs", { ...doc, docName: "a", pending: true }, "page-1");
    await db.put("docs", { ...doc, docName: "b", pending: false }, "page-2");
    expect(await storedPendingFor(ADA)).toBe(2);
    await closeUserResources(ADA);
  });

  it("is 0 when the database cannot be opened", async () => {
    const open = vi.spyOn(indexedDB, "open").mockImplementation(() => {
      throw new Error("unavailable");
    });
    expect(await storedPendingFor(CAT)).toBe(0);
    expect(open).toHaveBeenCalled();
    open.mockRestore();
  });
});
