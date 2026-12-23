import "fake-indexeddb/auto";
import { UserId, WorkspaceId } from "@tn/core/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ApiClient, HttpMethod, ResponseSchema, SendOptions } from "../api/client.ts";
import { ApiError } from "../api/errors.ts";
import { closeUserResources, type OutboxItem } from "./db.ts";
import { startOutboxFlusher } from "./flush.ts";
import { enqueue, list, remove } from "./outbox.ts";
import { getPending } from "./pending.ts";

const USER = UserId.parse("01950000-0000-7000-8000-0000000000d1");
const WS = WorkspaceId.parse("01950000-0000-7000-8000-0000000000d2");
const AT = "2026-12-09T10:00:00.000Z";

const item = (cmid: string): OutboxItem => ({
  v: 1,
  userId: USER,
  workspaceId: WS,
  accountIndex: 0,
  clientMutationId: cmid,
  kind: "database.patchRow",
  method: "PATCH",
  path: `/api/v1/workspaces/${WS}/rows/r1`,
  body: {},
  baseVersion: 1,
  createdAt: AT,
});

type Send = (opts: SendOptions) => unknown;

function setup(send: Send) {
  const timers: Array<{ fn: () => void; ms: number }> = [];
  const sent: string[] = [];
  const client: Pick<ApiClient, "send"> = {
    async send<T>(...args: [HttpMethod, string, unknown, ResponseSchema<T>, SendOptions]): Promise<T> {
      const [, , , schema, opts] = args;
      sent.push(opts.clientMutationId ?? "");
      return schema.parse(await send(opts));
    },
  };
  const flusher = startOutboxFlusher({
    client,
    userIds: [USER],
    now: () => AT,
    setTimeout: (fn, ms) => {
      timers.push({ fn, ms });
      return timers.length as unknown as ReturnType<typeof globalThis.setTimeout>;
    },
    clearTimeout: () => {},
  });
  return { flusher, timers, sent };
}

afterEach(async () => {
  for (const entry of await list(USER)) await remove(USER, entry.seq);
  await closeUserResources(USER);
});

describe("outbox replay of unlisted failures", () => {
  it("retries 429 with doubling, capped backoff, keeps the item first in line, and never rejects", async () => {
    await enqueue(item("m1"));
    await enqueue(item("m2"));
    let limited = true;
    const { flusher, timers, sent } = setup((opts) => {
      if (opts.clientMutationId === "m1" && limited) throw new ApiError("RATE_LIMITED", "slow down", { status: 429 });
      return {};
    });

    await expect(flusher.flushNow()).resolves.toBeUndefined();
    expect(sent).toEqual(["m1"]);
    expect(timers.map((t) => t.ms)).toEqual([1_000]);

    for (let i = 0; i < 7; i += 1) {
      timers.at(-1)!.fn();
      await vi.waitFor(() => expect(timers.length).toBe(i + 2));
    }
    expect(timers.map((t) => t.ms)).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000]);
    expect(new Set(sent)).toEqual(new Set(["m1"]));
    expect((await list(USER)).map((e) => e.item.clientMutationId)).toEqual(["m1", "m2"]);

    limited = false;
    timers.at(-1)!.fn();
    await vi.waitFor(async () => expect(await list(USER)).toEqual([]));
    expect(sent.slice(-2)).toEqual(["m1", "m2"]);
    flusher.stop();
  });

  it("a write queued while online (a 502) is replayed with backoff, with no online event or reconnect", async () => {
    let down = true;
    const { flusher, timers, sent } = setup(() => {
      if (down) throw new ApiError("NETWORK", "bad gateway", { status: 0 });
      return {};
    });

    await enqueue(item("m1"));
    await enqueue(item("m2"));
    // The second write waits on the same timer rather than pushing it back.
    expect(timers.map((t) => t.ms)).toEqual([1_000]);

    timers.at(-1)!.fn();
    await vi.waitFor(() => expect(timers.map((t) => t.ms)).toEqual([1_000, 2_000]));
    expect((await list(USER)).map((e) => e.item.clientMutationId)).toEqual(["m1", "m2"]);

    down = false;
    timers.at(-1)!.fn();
    await vi.waitFor(async () => expect(await list(USER)).toEqual([]));
    expect(sent).toEqual(["m1", "m1", "m2"]);
    flusher.stop();
  });

  it.each([408, 401, 502])("treats %i as retryable (item stays queued)", async (status) => {
    await enqueue(item("m1"));
    const { flusher, timers } = setup(() => {
      throw new ApiError("X", "x", { status });
    });
    await flusher.flushNow();
    expect(timers).toHaveLength(1);
    expect(await list(USER)).toHaveLength(1);
    flusher.stop();
  });

  it("parks an item that keeps failing with an unlisted status (413) as failed and moves on, keeping FIFO", async () => {
    await enqueue(item("m1"));
    await enqueue(item("m2"));
    const { flusher, timers, sent } = setup((opts) => {
      if (opts.clientMutationId === "m1") throw new ApiError("PAYLOAD_TOO_LARGE", "big", { status: 413 });
      return {};
    });
    const failedBefore = getPending().failed.length;

    await flusher.flushNow();
    for (let i = 0; i < 4; i += 1) {
      expect(await list(USER)).toHaveLength(2);
      timers.at(-1)!.fn();
      await vi.waitFor(() => expect(sent.filter((c) => c === "m1")).toHaveLength(i + 2));
    }
    await vi.waitFor(async () => expect(await list(USER)).toEqual([]));
    expect(sent.filter((c) => c === "m1")).toHaveLength(5);
    expect(sent.at(-1)).toBe("m2");
    const failed = getPending().failed.slice(failedBefore);
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ code: "PAYLOAD_TOO_LARGE", userId: USER, kind: "database.patchRow" });
    flusher.stop();
  });

  it("a non-ApiError failure (e.g. a malformed reply) is handled the same way and does not reject", async () => {
    await enqueue(item("m1"));
    const { flusher, timers } = setup(() => {
      throw new RangeError("boom");
    });
    await expect(flusher.flushNow()).resolves.toBeUndefined();
    expect(timers).toHaveLength(1);
    flusher.stop();
  });

  it("a storage failure while listing schedules a retry instead of rejecting", async () => {
    const timers: Array<{ fn: () => void; ms: number }> = [];
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const flusher = startOutboxFlusher({
      client: { send: () => Promise.reject(new Error("unused")) },
      userIds: [USER],
      list: () => Promise.reject(new Error("idb gone")),
      setTimeout: (fn, ms) => {
        timers.push({ fn, ms });
        return timers.length as unknown as ReturnType<typeof globalThis.setTimeout>;
      },
      clearTimeout: () => {},
    });
    try {
      await expect(flusher.flushNow()).resolves.toBeUndefined();
      expect(timers.map((t) => t.ms)).toEqual([1_000]);
    } finally {
      errors.mockRestore();
      flusher.stop();
    }
  });
});
