import { EventEmitter } from "node:events";
import type { ClientRequest, IncomingMessage } from "node:http";
import type https from "node:https";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FetchError } from "./port.ts";
import { createSafeFetch, type HttpsTransport } from "./safe.ts";

class FakeClientRequest extends EventEmitter {
  readonly written: Array<string | Uint8Array> = [];
  destroyed = false;
  ended = false;

  write(chunk: string | Uint8Array): boolean {
    this.written.push(chunk);
    return true;
  }

  end(): this {
    this.ended = true;
    return this;
  }

  destroy(): this {
    this.destroyed = true;
    return this;
  }
}

class FakeIncomingMessage extends EventEmitter {
  statusCode: number;
  headers: Record<string, string | string[] | undefined>;
  destroyed = false;

  constructor(statusCode: number, headers: Record<string, string | string[] | undefined> = {}) {
    super();
    this.statusCode = statusCode;
    this.headers = headers;
  }

  destroy(): this {
    this.destroyed = true;
    return this;
  }
}

async function expectFetchError(promise: Promise<unknown>, code: string): Promise<FetchError> {
  try {
    await promise;
    expect.unreachable(`Expected FetchError(${code}) but promise resolved`);
  } catch (err) {
    expect(err).toBeInstanceOf(FetchError);
    expect((err as FetchError).code).toBe(code);
    return err as FetchError;
  }
}

describe("createSafeFetch", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const noopTransport: HttpsTransport = () => new FakeClientRequest() as unknown as ClientRequest;

  const blockedUrlCases: Array<[label: string, url: string]> = [
    ["http scheme", "http://example.com"],
    ["non-443 port", "https://example.com:8443"],
    ["invalid url", "not a url"],
  ];

  it.each(blockedUrlCases)("rejects %s (%s) with FETCH_BLOCKED", async (_label, url) => {
    const resolve = vi.fn(async () => ["8.8.8.8"]);
    const safeFetch = createSafeFetch({ resolve, transport: noopTransport, userAgent: "Qotion/1.0" });
    await expectFetchError(
      safeFetch.request({ method: "GET", url, maxBytes: 1024, timeoutMs: 1000 }),
      "FETCH_BLOCKED",
    );
    expect(resolve).not.toHaveBeenCalled();
  });

  const blockedIpResolutionCases: Array<[label: string, ips: string[]]> = [
    ["127.0.0.1", ["127.0.0.1"]],
    ["10.0.0.1", ["10.0.0.1"]],
    ["172.16.0.1", ["172.16.0.1"]],
    ["192.168.1.1", ["192.168.1.1"]],
    ["169.254.169.254", ["169.254.169.254"]],
    ["100.64.0.1", ["100.64.0.1"]],
    ["0.0.0.0", ["0.0.0.0"]],
    ["192.0.2.1", ["192.0.2.1"]],
    ["198.51.100.1", ["198.51.100.1"]],
    ["203.0.113.1", ["203.0.113.1"]],
    ["::1", ["::1"]],
    ["fc00::1", ["fc00::1"]],
    ["fe80::1", ["fe80::1"]],
    ["::ffff:127.0.0.1", ["::ffff:127.0.0.1"]],
    ["2002:7f00:1::", ["2002:7f00:1::"]],
    ["2001:db8::1", ["2001:db8::1"]],
    ["100::1", ["100::1"]],
    ["224.0.0.1", ["224.0.0.1"]],
    ["mixed [8.8.8.8, 10.0.0.1]", ["8.8.8.8", "10.0.0.1"]],
  ];

  it.each(blockedIpResolutionCases)(
    "rejects host resolving to %s with FETCH_BLOCKED",
    async (_label, ips) => {
      const safeFetch = createSafeFetch({
        resolve: async () => ips,
        transport: noopTransport,
        userAgent: "Qotion/1.0",
      });
      await expectFetchError(
        safeFetch.request({ method: "GET", url: "https://example.com/data", maxBytes: 1024, timeoutMs: 1000 }),
        "FETCH_BLOCKED",
      );
    },
  );

  it.each([
    ["2002:0808:0808::", "2002:0808:0808::", 6],
    ["8.8.8.8", "8.8.8.8", 4],
  ])("allows host resolving to %s and pins it", async (_label, allowedIp, expectedFamily) => {
    let capturedOptions: https.RequestOptions | undefined;
    const transport: HttpsTransport = (options, cb) => {
      capturedOptions = options;
      const req = new FakeClientRequest();
      queueMicrotask(() => {
        const res = new FakeIncomingMessage(200, { "content-type": "application/json" });
        cb(res as unknown as IncomingMessage);
        res.emit("data", Buffer.from('{"ok":true}'));
        res.emit("end");
      });
      return req as unknown as ClientRequest;
    };

    const safeFetch = createSafeFetch({
      resolve: async () => [allowedIp],
      transport,
      userAgent: "Qotion/1.0",
    });

    const result = await safeFetch.request({
      method: "GET",
      url: "https://api.example.com/v1/test?a=1",
      headers: { authorization: "Bearer secret" },
      maxBytes: 1024,
      timeoutMs: 1000,
    });

    expect(result.status).toBe(200);
    expect(new TextDecoder().decode(result.body)).toBe('{"ok":true}');
    expect(result.headers["content-type"]).toBe("application/json");
    expect(capturedOptions?.servername).toBe("api.example.com");
    expect(capturedOptions?.path).toBe("/v1/test?a=1");

    const lookup = capturedOptions?.lookup;
    expect(lookup).toBeTypeOf("function");
    const single = await new Promise<{ address: string | unknown[]; family?: number }>((resolveLookup) => {
      lookup!("api.example.com", { all: false }, (_err, address, family) => {
        resolveLookup({ address, family });
      });
    });
    expect(single).toEqual({ address: allowedIp, family: expectedFamily });

    const all = await new Promise<unknown>((resolveLookup) => {
      lookup!("api.example.com", { all: true }, (_err, addresses) => {
        resolveLookup(addresses);
      });
    });
    expect(all).toEqual([{ address: allowedIp, family: expectedFamily }]);
  });

  it("rejects 302 redirect with FETCH_REDIRECT", async () => {
    const transport: HttpsTransport = (_options, cb) => {
      const req = new FakeClientRequest();
      queueMicrotask(() => {
        const res = new FakeIncomingMessage(302, { location: "https://127.0.0.1/" });
        cb(res as unknown as IncomingMessage);
      });
      return req as unknown as ClientRequest;
    };

    const safeFetch = createSafeFetch({
      resolve: async () => ["8.8.8.8"],
      transport,
      userAgent: "Qotion/1.0",
    });

    await expectFetchError(
      safeFetch.request({ method: "GET", url: "https://example.com/", maxBytes: 1024, timeoutMs: 1000 }),
      "FETCH_REDIRECT",
    );
  });

  describe("with maxRedirects", () => {
    type Hop = { host: string; path: string; headers: Record<string, unknown> };
    /** Serves `routes[host+path]`: a Location to redirect to, or a 200 body. */
    function routedTransport(routes: Record<string, string>, hops: Hop[]): HttpsTransport {
      return (options, cb) => {
        const req = new FakeClientRequest();
        const key = `${String(options.hostname)}${String(options.path)}`;
        hops.push({ host: String(options.hostname), path: String(options.path), headers: { ...(options.headers as Record<string, unknown>) } });
        queueMicrotask(() => {
          const target = routes[key];
          const res = target?.startsWith("redirect:") === true ? new FakeIncomingMessage(302, { location: target.slice(9) }) : new FakeIncomingMessage(200);
          cb(res as unknown as IncomingMessage);
          res.emit("data", Buffer.from(target ?? "missing"));
          res.emit("end");
        });
        return req as unknown as ClientRequest;
      };
    }
    const resolveMap = (map: Record<string, string>) => async (host: string) => [map[host] ?? "8.8.8.8"];

    it("follows a redirect to another public host and drops headers across origins", async () => {
      const hops: Hop[] = [];
      const routes = { "a.example.com/x": "redirect:https://b.example.com/y", "b.example.com/y": "image" };
      const safeFetch = createSafeFetch({ resolve: resolveMap({}), transport: routedTransport(routes, hops), userAgent: "Qotion/1.0" });
      const res = await safeFetch.request({ method: "GET", url: "https://a.example.com/x", headers: { authorization: "x" }, maxBytes: 1024, timeoutMs: 1000, maxRedirects: 3 });
      expect(new TextDecoder().decode(res.body)).toBe("image");
      expect(hops.map((h) => h.host)).toEqual(["a.example.com", "b.example.com"]);
      expect(hops[1]?.headers["authorization"]).toBeUndefined();
    });

    it.each([
      ["a host resolving to a private address", "https://inner.example.com/", "FETCH_BLOCKED"],
      ["a literal loopback address", "https://127.0.0.1/", "FETCH_BLOCKED"],
      ["a tailnet (CGNAT) address", "https://100.100.1.1/", "FETCH_BLOCKED"],
      ["plain http", "http://b.example.com/", "FETCH_BLOCKED"],
    ])("refuses a redirect to %s", async (_label, location, code) => {
      const hops: Hop[] = [];
      const routes = { "a.example.com/x": `redirect:${location}` };
      const resolve = resolveMap({ "inner.example.com": "10.1.2.3" });
      const safeFetch = createSafeFetch({ resolve, transport: routedTransport(routes, hops), userAgent: "Qotion/1.0" });
      await expectFetchError(safeFetch.request({ method: "GET", url: "https://a.example.com/x", maxBytes: 1024, timeoutMs: 1000, maxRedirects: 3 }), code);
      expect(hops).toHaveLength(1);
    });

    it("stops after maxRedirects hops", async () => {
      const hops: Hop[] = [];
      const routes = { "a.example.com/1": "redirect:/2", "a.example.com/2": "redirect:/3", "a.example.com/3": "redirect:/4" };
      const safeFetch = createSafeFetch({ resolve: resolveMap({}), transport: routedTransport(routes, hops), userAgent: "Qotion/1.0" });
      await expectFetchError(safeFetch.request({ method: "GET", url: "https://a.example.com/1", maxBytes: 1024, timeoutMs: 1000, maxRedirects: 2 }), "FETCH_REDIRECT");
      expect(hops).toHaveLength(3);
    });
  });

  it("rejects body > maxBytes with FETCH_TOO_LARGE", async () => {
    let fakeRes: FakeIncomingMessage | undefined;
    const transport: HttpsTransport = (_options, cb) => {
      const req = new FakeClientRequest();
      queueMicrotask(() => {
        fakeRes = new FakeIncomingMessage(200);
        cb(fakeRes as unknown as IncomingMessage);
        fakeRes.emit("data", Buffer.from("123456"));
        fakeRes.emit("data", Buffer.from("78901"));
      });
      return req as unknown as ClientRequest;
    };

    const safeFetch = createSafeFetch({
      resolve: async () => ["8.8.8.8"],
      transport,
      userAgent: "Qotion/1.0",
    });

    await expectFetchError(
      safeFetch.request({ method: "GET", url: "https://example.com/", maxBytes: 10, timeoutMs: 1000 }),
      "FETCH_TOO_LARGE",
    );
    expect(fakeRes?.destroyed).toBe(true);
  });

  it("rejects hanging request with FETCH_TIMEOUT using fake timers", async () => {
    vi.useFakeTimers();
    let fakeReq: FakeClientRequest | undefined;
    const transport: HttpsTransport = () => {
      fakeReq = new FakeClientRequest();
      return fakeReq as unknown as ClientRequest;
    };

    const safeFetch = createSafeFetch({
      resolve: async () => ["8.8.8.8"],
      transport,
      userAgent: "Qotion/1.0",
    });

    const pending = safeFetch.request({
      method: "GET",
      url: "https://example.com/hang",
      maxBytes: 1024,
      timeoutMs: 5000,
    });
    const assertion = expectFetchError(pending, "FETCH_TIMEOUT");

    await vi.advanceTimersByTimeAsync(5000);
    await assertion;
    expect(fakeReq?.destroyed).toBe(true);
  });

  it("counts a hanging DNS lookup against the same deadline (FETCH_TIMEOUT, no request sent)", async () => {
    vi.useFakeTimers();
    const transport = vi.fn(noopTransport);
    const safeFetch = createSafeFetch({ resolve: () => new Promise<string[]>(() => {}), transport, userAgent: "Qotion/1.0" });
    const assertion = expectFetchError(safeFetch.request({ method: "GET", url: "https://slow-dns.example.com/", maxBytes: 1024, timeoutMs: 5000 }), "FETCH_TIMEOUT");
    await vi.advanceTimersByTimeAsync(5000);
    await assertion;
    expect(transport).not.toHaveBeenCalled();
  });

  it("gives the request only the time the DNS lookup left", async () => {
    vi.useFakeTimers();
    let fakeReq: FakeClientRequest | undefined;
    const transport: HttpsTransport = () => {
      fakeReq = new FakeClientRequest();
      return fakeReq as unknown as ClientRequest;
    };
    const resolve = () => new Promise<string[]>((done) => setTimeout(() => done(["8.8.8.8"]), 4000));
    const safeFetch = createSafeFetch({ resolve, transport, userAgent: "Qotion/1.0" });
    const assertion = expectFetchError(safeFetch.request({ method: "GET", url: "https://example.com/hang", maxBytes: 1024, timeoutMs: 5000 }), "FETCH_TIMEOUT");
    await vi.advanceTimersByTimeAsync(5000);
    await assertion;
    expect(fakeReq?.destroyed).toBe(true);
  });
});
