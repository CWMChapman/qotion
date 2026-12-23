import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reportReachable, reportUnreachable, resetConnectivity } from "../offline/connectivity.ts";
import { PROBE_EVERY_MS, resetProbeGate } from "./probeGate.ts";
import { reportingFetch } from "./reportingFetch.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  reportReachable("ws");
  resetConnectivity();
  resetProbeGate();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("probe gate", () => {
  it("sends one GET per window while the server is down, writes always, and all again once it is back", async () => {
    let up = false;
    const network = vi.fn(async () => {
      if (!up) throw new TypeError("Failed to fetch");
      return new Response("{}");
    });
    const request = reportingFetch(network);
    const get = () => request("/api/v1/x").catch(() => null);
    reportUnreachable("ws");
    for (let i = 0; i < 3; i++) await get();
    expect(network).toHaveBeenCalledTimes(3);

    await Promise.all([get(), get(), get()]);
    expect(network).toHaveBeenCalledTimes(3);
    await request("/api/v1/x", { method: "POST" }).catch(() => null);
    expect(network).toHaveBeenCalledTimes(4);

    vi.advanceTimersByTime(PROBE_EVERY_MS);
    await Promise.all([get(), get(), get()]);
    expect(network).toHaveBeenCalledTimes(5);

    up = true;
    vi.advanceTimersByTime(PROBE_EVERY_MS);
    await Promise.all([get(), get(), get()]);
    expect(network).toHaveBeenCalledTimes(8);
  });
});

/** HTTP and a socket have both failed often enough for the server to count as down. */
function takeDown(report: typeof reportUnreachable): void {
  for (const source of ["ws", "http", "http", "http"] as const) report(source);
}

describe("probe gate: hung probes, reloads and recovery", () => {
  it("skips the waiters of a hung probe instead of sending them all", async () => {
    const network = vi.fn(() => new Promise<Response>(() => {}));
    const request = reportingFetch(network);
    takeDown(reportUnreachable);
    void request("/api/v1/x");
    const waiters = Promise.allSettled([request("/api/v1/x"), request("/api/v1/x"), request("/api/v1/x")]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect((await waiters).map((w) => w.status)).toEqual(["rejected", "rejected", "rejected"]);
    expect(network).toHaveBeenCalledTimes(1);
  });

  it("treats a Request's own method and a lowercase one as writes", async () => {
    const network = vi.fn(async () => new Response("{}", { status: 502 }));
    const request = reportingFetch(network);
    takeDown(reportUnreachable);
    await request("http://x/a").catch(() => null);
    await request(new Request("http://x/a", { method: "POST" })).catch(() => null);
    await request("http://x/a", { method: "post" }).catch(() => null);
    expect(network).toHaveBeenCalledTimes(3);
  });

  async function reloaded(items: Map<string, string>) {
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
      removeItem: (key: string) => void items.delete(key),
    });
    vi.resetModules();
    return {
      connectivity: await import("../offline/connectivity.ts"),
      gate: await import("./probeGate.ts"),
    };
  }

  it("probes first after a reload against a server that was down", async () => {
    const { gate } = await reloaded(new Map([["tn:v1:http-down", "1"]]));
    const run = vi.fn(() => new Promise<string>((resolve) => setTimeout(() => resolve("sent"), 10)));
    const results = Promise.all([gate.gatedGet(run, () => "skipped"), gate.gatedGet(run, () => "skipped")]);
    gate.probeFailed();
    await vi.advanceTimersByTimeAsync(10);
    expect(await results).toEqual(["sent", "skipped"]);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("remembers that the server is down, and forgets it once it is reachable again", async () => {
    const items = new Map<string, string>();
    const { connectivity, gate } = await reloaded(items);
    takeDown(connectivity.reportUnreachable);
    gate.probeFailed();
    expect(items.get("tn:v1:http-down")).toBe("1");
    expect(connectivity.isServerReachable()).toBe(false);
    connectivity.reportReachable("ws");
    expect(items.has("tn:v1:http-down")).toBe(false);
    expect(await gate.gatedGet(async () => "sent", () => "skipped")).toBe("sent");
  });
});
