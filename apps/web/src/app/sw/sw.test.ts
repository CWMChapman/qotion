import { afterEach, describe, expect, it, vi } from "vitest";

const ORIGIN = "https://qotion.example";
const SHELL = "<main>cached shell</main>";

interface FakeFetchEvent {
  request: { url: string; method: string; mode: string; keepalive?: boolean };
  respondWith(response: Promise<Response>): void;
}

/** Stubs the worker global, loads sw.ts into it and returns the listeners it registered. */
async function loadWorker(): Promise<Map<string, (event: FakeFetchEvent) => void>> {
  const listeners = new Map<string, (event: FakeFetchEvent) => void>();
  vi.stubGlobal("skipWaiting", async () => {});
  vi.stubGlobal("clients", {});
  vi.stubGlobal("registration", {});
  vi.stubGlobal("location", { origin: ORIGIN });
  vi.stubGlobal("addEventListener", (type: string, listener: (event: FakeFetchEvent) => void) => {
    listeners.set(type, listener);
  });
  vi.resetModules();
  await import("./sw.ts");
  return listeners;
}

/**
 * Loads sw.ts against a fake worker global and runs one request through its fetch listener. The cache holds
 * `cached` under one key only: the shell path for a navigation, else the request itself.
 */
async function handle(
  { path, mode }: { path: string; mode: string },
  status: number,
  cached: string | null,
): Promise<Response> {
  const request = { url: `${ORIGIN}${path}`, method: "GET", mode };
  const cachedKey: unknown = mode === "navigate" ? "/index.html" : request;
  vi.stubGlobal("caches", {
    open: async () => ({
      match: async (key: unknown) => (key === cachedKey && cached !== null ? new Response(cached) : undefined),
      put: async () => {},
    }),
  });
  vi.stubGlobal("fetch", async () => new Response("gateway page", { status }));
  const listeners = await loadWorker();
  let answer: Promise<Response> | undefined;
  listeners.get("fetch")?.({
    request,
    respondWith: (response) => void (answer = response),
  });
  if (answer === undefined) throw new Error("the request was not handled");
  return answer;
}

const navigate = (status: number, cached: string | null): Promise<Response> =>
  handle({ path: "/u/0/w/a", mode: "navigate" }, status, cached);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("navigation behind a gateway", () => {
  it.each([502, 503, 504])("serves the cached shell for a %i", async (status) => {
    await expect((await navigate(status, SHELL)).text()).resolves.toBe(SHELL);
  });

  it("returns the response when there is no cached shell, or for another status", async () => {
    expect((await navigate(502, null)).status).toBe(502);
    expect((await navigate(500, SHELL)).status).toBe(500);
  });
});

describe("static file behind a gateway", () => {
  it("serves the cached copy for a 502", async () => {
    await expect((await handle({ path: "/favicon.svg", mode: "no-cors" }, 502, "<svg/>")).text()).resolves.toBe("<svg/>");
  });
});

describe("a write that outlives its page", () => {
  /** A worker whose PUT stays pending until the test settles it. */
  async function relayWorker() {
    const sent: string[] = [];
    const write = { succeed: (): void => {}, fail: (): void => {} };
    vi.stubGlobal("fetch", (request: { method: string }) => {
      sent.push(request.method);
      if (request.method === "GET") return Promise.resolve(new Response("read"));
      return new Promise<Response>((resolve, reject) => {
        write.succeed = () => resolve(new Response("written"));
        write.fail = () => reject(new TypeError("offline"));
      });
    });
    const listeners = await loadWorker();
    const dispatch = (method: string, keepalive: boolean): Promise<Response> | undefined => {
      let answer: Promise<Response> | undefined;
      listeners.get("fetch")?.({
        request: { url: `${ORIGIN}/api/v1/workspaces/w1/views/v1`, method, mode: "cors", keepalive },
        respondWith: (response) => void (answer = response),
      });
      return answer;
    };
    return { sent, write, dispatch };
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it("is sent by the worker, and the next API read waits for it", async () => {
    const { sent, write, dispatch } = await relayWorker();
    expect(dispatch("GET", false)).toBeUndefined();
    const put = dispatch("PUT", true);
    const read = dispatch("GET", false);
    expect(sent).toEqual(["PUT"]);
    write.succeed();
    await put;
    await expect((await read)?.text()).resolves.toBe("read");
    expect(sent).toEqual(["PUT", "GET"]);
  });

  it("releases the waiting read when it fails", async () => {
    const { sent, write, dispatch } = await relayWorker();
    const put = dispatch("PUT", true);
    const read = dispatch("GET", false);
    write.fail();
    await expect(put).rejects.toThrow("offline");
    await expect((await read)?.text()).resolves.toBe("read");
    expect(sent).toEqual(["PUT", "GET"]);
    expect(dispatch("GET", false)).toBeUndefined();
  });

  it("stops holding reads when it stalls", async () => {
    vi.useFakeTimers();
    const { sent, dispatch } = await relayWorker();
    void dispatch("PUT", true);
    const read = dispatch("GET", false);
    await vi.advanceTimersByTimeAsync(2999);
    expect(sent).toEqual(["PUT"]);
    await vi.advanceTimersByTimeAsync(1);
    await expect((await read)?.text()).resolves.toBe("read");
    expect(dispatch("GET", false)).toBeUndefined();
  });
});
