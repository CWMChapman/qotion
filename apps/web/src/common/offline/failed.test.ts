import "fake-indexeddb/auto";
import { UserId, WorkspaceId } from "@tn/core/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { closeUserResources, getUserDb } from "./db.ts";
import { describeFailed, discardFailed, recordFailed, retryFailed } from "./failed.ts";
import { startOutboxFlusher } from "./flush.ts";
import { enqueue, list, remove } from "./outbox.ts";
import { clearUserPending, getPending, seedFromStorage } from "./pending.ts";

const USER = UserId.parse("01950000-0000-7000-8000-0000000000fa");
const WS = WorkspaceId.parse("01950000-0000-7000-8000-000000000011");

const parked = (clientMutationId: string) => ({
  v: 1 as const,
  userId: USER,
  workspaceId: WS,
  accountIndex: 0,
  clientMutationId,
  kind: "database.patchRow",
  method: "PATCH" as const,
  path: `/api/v1/workspaces/${WS}/rows/r1`,
  body: { props: {} },
  code: "NOT_FOUND",
  title: "Widget",
  at: "2026-12-09T10:00:00.000Z",
});

const queued = (clientMutationId: string) => ({
  v: 1 as const,
  userId: USER,
  workspaceId: WS,
  accountIndex: 0,
  clientMutationId,
  kind: "database.patchRow",
  method: "PATCH" as const,
  path: `/api/v1/workspaces/${WS}/rows/${clientMutationId}`,
  body: { props: {} },
  baseVersion: 1,
  createdAt: "2026-12-09T10:00:00.000Z",
});

describe("failed writes", () => {
  afterEach(async () => {
    for (const entry of await list(USER)) await remove(USER, entry.seq);
    await (await getUserDb(USER)).clear("failed");
    clearUserPending(USER);
    await closeUserResources(USER);
  });

  it("records, and loads again after a reopen", async () => {
    await recordFailed(parked("f1"));
    await enqueue(queued("q1"));
    await enqueue(queued("q2"));
    await (await getUserDb(USER)).put(
      "docs",
      { v: 1, docName: "d1", workspaceId: WS, pending: true, updatedAt: "2026-12-09T10:00:00.000Z" },
      "p1",
    );
    // A reload: memory is empty and the connection is new.
    clearUserPending(USER);
    await closeUserResources(USER);
    expect(getPending()).toMatchObject({ outbox: 0, docs: 0, failed: [] });

    await seedFromStorage(USER);
    expect(getPending()).toMatchObject({ outbox: 2, docs: 1, failed: [parked("f1")] });
    expect(describeFailed(parked("f1"))).toEqual({ what: "Change to “Widget”", why: "it was deleted or moved to Trash" });
  });

  it("the flusher seeds the pending state when it starts", async () => {
    await enqueue(queued("q3"));
    await enqueue(queued("q4"));
    clearUserPending(USER);
    await closeUserResources(USER);

    const flusher = startOutboxFlusher({ client: { send: () => new Promise<never>(() => {}) }, userIds: [USER] });
    await vi.waitFor(() => expect(getPending().outbox).toBe(2));
    flusher.stop();
  });

  it("retry re-enqueues without a base version, once", async () => {
    await recordFailed(parked("f2"));
    await Promise.all([retryFailed(USER, "f2"), retryFailed(USER, "f2")]);
    await retryFailed(USER, "f2");
    const queued = await list(USER);
    expect(queued).toHaveLength(1);
    expect(queued[0]?.item).toMatchObject({ baseVersion: null, body: { props: {} }, path: parked("f2").path });
    expect(getPending().failed).toEqual([]);
    expect(await (await getUserDb(USER)).count("failed")).toBe(0);
  });

  it("discard deletes", async () => {
    await recordFailed(parked("f3"));
    await discardFailed(USER, "f3");
    expect(getPending().failed).toEqual([]);
    expect(await (await getUserDb(USER)).count("failed")).toBe(0);
    expect(await list(USER)).toEqual([]);
  });
});
