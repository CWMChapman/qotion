import { describe, expect, it, vi } from "vitest";
import { WriteCancelled, createWriteQueue } from "./write-queue.ts";

function deferred<T>() {
  let resolve: (v: T) => void = () => undefined;
  let reject: (e: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup(debounceMs = 100) {
  const sends: Array<{ doc: string; chained: number | undefined; reply: ReturnType<typeof deferred<number>> }> = [];
  const queue = createWriteQueue<string>({
    debounceMs,
    send: (doc, chained) => {
      const reply = deferred<number>();
      sends.push({ doc, chained, reply });
      return reply.promise;
    },
  });
  return { queue, sends };
}

describe("write queue", () => {
  it("hide while a request is in flight: a hidden tab chains the next one, an unload overtakes it", async () => {
    vi.useFakeTimers();
    const { queue, sends } = setup(100);
    const hidden: Array<[string, number | undefined, boolean]> = [];
    const keep = (doc: string, chained: number | undefined, overtaking: boolean): Promise<number> => {
      hidden.push([doc, chained, overtaking]);
      return Promise.resolve(9);
    };
    const first = queue.write("a", { debounceMs: 0 });
    const second = queue.write("b");
    queue.hide(false, keep);
    expect(hidden).toEqual([]);
    sends[0]?.reply.resolve(5);
    await vi.advanceTimersByTimeAsync(0);
    expect(sends.map((s) => [s.doc, s.chained])).toEqual([["a", undefined], ["b", 5]]);
    queue.hide(true, keep);
    expect(hidden).toEqual([["b", 5, true]]);
    await expect(Promise.all([first, second])).resolves.toBeDefined();
    vi.useRealTimers();
  });

  it("an unload does not repeat a keepalive send that is still in flight", async () => {
    const { queue, sends } = setup(100);
    const keep = vi.fn(() => new Promise<number>(() => undefined));
    void queue.write("a");
    queue.hide(false, keep);
    queue.hide(true, keep);
    expect(keep).toHaveBeenCalledTimes(1);
    expect(sends).toHaveLength(0);
  });

  it("coalesces writes inside the debounce window into the latest document", async () => {
    vi.useFakeTimers();
    const { queue, sends } = setup();
    const first = queue.write("a");
    void queue.write("b");
    const last = queue.write("c");
    await vi.advanceTimersByTimeAsync(99);
    expect(sends).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(sends.map((s) => s.doc)).toEqual(["c"]);
    sends[0]?.reply.resolve(2);
    await expect(Promise.all([first, last])).resolves.toEqual([undefined, undefined]);
    vi.useRealTimers();
  });

  it("keeps one request in flight and chains the next send on the returned version", async () => {
    vi.useFakeTimers();
    const { queue, sends } = setup(0);
    const done = queue.write("a");
    expect(sends).toHaveLength(1);
    expect(sends[0]?.chained).toBeUndefined();
    const second = queue.write("b");
    void queue.write("c");
    expect(sends).toHaveLength(1);
    sends[0]?.reply.resolve(5);
    await vi.advanceTimersByTimeAsync(0);
    expect(sends.map((s) => [s.doc, s.chained])).toEqual([["a", undefined], ["c", 5]]);
    sends[1]?.reply.resolve(6);
    await expect(Promise.all([done, second])).resolves.toBeDefined();
    vi.useRealTimers();
  });

  it("a per-write debounce overrides the default", async () => {
    vi.useFakeTimers();
    const { queue, sends } = setup(100);
    void queue.write("a", { debounceMs: 500 });
    await vi.advanceTimersByTimeAsync(499);
    expect(sends).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(sends).toHaveLength(1);
    vi.useRealTimers();
  });

  it("flush sends the pending document now; an idle queue flushes at once", async () => {
    vi.useFakeTimers();
    const { queue, sends } = setup(1000);
    await expect(queue.flush()).resolves.toBeUndefined();
    const written = queue.write("a");
    const flushed = queue.flush();
    expect(sends.map((s) => s.doc)).toEqual(["a"]);
    sends[0]?.reply.resolve(1);
    await expect(Promise.all([written, flushed])).resolves.toBeDefined();
    vi.useRealTimers();
  });

  it("an error stops the chain, rejects waiters and drops the pending document", async () => {
    vi.useFakeTimers();
    const { queue, sends } = setup(0);
    const first = queue.write("a");
    const second = queue.write("b");
    const flushed = queue.flush();
    const failures = Promise.allSettled([first, second, flushed]);
    sends[0]?.reply.reject(new Error("boom"));
    const results = await failures;
    expect(results.map((r) => r.status)).toEqual(["rejected", "rejected", "rejected"]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(sends).toHaveLength(1);
    void queue.write("c");
    expect(sends[1]?.chained).toBeUndefined();
    vi.useRealTimers();
  });

  it("cancel drops the timer and pending document, ignores the in-flight result and rejects waiters", async () => {
    vi.useFakeTimers();
    const { queue, sends } = setup(100);
    const queued = queue.write("a");
    const settled = Promise.allSettled([queued]);
    queue.cancel();
    const [result] = await settled;
    expect(result?.status === "rejected" && result.reason instanceof WriteCancelled).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(sends).toHaveLength(0);

    const { queue: q2, sends: s2 } = setup(0);
    const inFlight = Promise.allSettled([q2.write("x")]);
    q2.cancel();
    s2[0]?.reply.resolve(3);
    await inFlight;
    void q2.write("y");
    expect(s2[1]?.chained).toBeUndefined();
    vi.useRealTimers();
  });
});
