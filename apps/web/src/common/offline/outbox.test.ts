import "fake-indexeddb/auto";
import { UserId, WorkspaceId } from "@tn/core/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { closeUserResources, type OutboxItem } from "./db.ts";
import { enqueue, list, remove, replaceQueued } from "./outbox.ts";
import { getPending } from "./pending.ts";

const USER_A = UserId.parse("01950000-0000-7000-8000-00000000000a");
const USER_B = UserId.parse("01950000-0000-7000-8000-00000000000b");
const WS_1 = WorkspaceId.parse("01950000-0000-7000-8000-000000000011");
const WS_2 = WorkspaceId.parse("01950000-0000-7000-8000-000000000012");

function makeItem(overrides: Partial<OutboxItem> = {}): OutboxItem {
  return {
    v: 1,
    userId: USER_A,
    workspaceId: WS_1,
    accountIndex: 0,
    clientMutationId: "cmid-1",
    kind: "database.patchRow",
    method: "PATCH",
    path: `/api/v1/workspaces/${WS_1}/rows/r1`,
    body: { props: { p1: "hello" } },
    baseVersion: 7,
    createdAt: "2026-12-09T10:00:00.000Z",
    ...overrides,
  };
}

describe("outbox", () => {
  afterEach(async () => {
    for (const entry of await list(USER_A)) await remove(USER_A, entry.seq);
    for (const entry of await list(USER_B)) await remove(USER_B, entry.seq);
    await closeUserResources(USER_A);
    await closeUserResources(USER_B);
  });

  it("enqueues in FIFO order, lists optionally by workspace, removes by seq, and updates pending count", async () => {
    const s1 = await enqueue(makeItem({ clientMutationId: "m1", workspaceId: WS_1 }));
    const s2 = await enqueue(makeItem({ clientMutationId: "m2", workspaceId: WS_2 }));
    const s3 = await enqueue(makeItem({ clientMutationId: "m3", workspaceId: WS_1 }));

    expect(s1).toBeLessThan(s2);
    expect(s2).toBeLessThan(s3);
    expect(getPending().outbox).toBe(3);

    expect((await list(USER_A)).map((e) => e.item.clientMutationId)).toEqual(["m1", "m2", "m3"]);
    expect((await list(USER_A, WS_1)).map((e) => e.item.clientMutationId)).toEqual(["m1", "m3"]);

    await remove(USER_A, s2);
    expect(getPending().outbox).toBe(2);
    expect((await list(USER_A)).map((e) => e.item.clientMutationId)).toEqual(["m1", "m3"]);
  });

  it("replaces a queued rename with the newer one and keeps the first one's base version", async () => {
    const rename = (title: string, baseVersion: number): OutboxItem =>
      makeItem({ clientMutationId: title, kind: "page.title", path: "/p1", body: { title }, baseVersion });
    await enqueue(makeItem({ clientMutationId: "row" }));
    await replaceQueued(rename("one", 3));
    await replaceQueued(rename("two", 4));

    expect((await list(USER_A)).map((e) => [e.item.clientMutationId, e.item.baseVersion])).toEqual([
      ["row", 7],
      ["two", 3],
    ]);
    expect(getPending().outbox).toBe(2);
  });
});
