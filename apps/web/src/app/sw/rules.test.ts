import { describe, expect, it } from "vitest";
import { cacheName, classify, isCacheableResponse, type SwStrategy } from "./rules.ts";

const ORIGIN = "https://qotion.example";

describe("classify", () => {
  const cases: ReadonlyArray<{
    readonly name: string;
    readonly url: string;
    readonly method?: string;
    readonly mode?: string;
    readonly expected: SwStrategy;
  }> = [
    { name: "bypass api page", url: `${ORIGIN}/api/v1/workspaces/w1/pages/x`, expected: "bypass" },
    { name: "bypass api file", url: `${ORIGIN}/api/v1/files/x`, expected: "bypass" },
    { name: "bypass collab", url: `${ORIGIN}/collab`, expected: "bypass" },
    { name: "bypass ws", url: `${ORIGIN}/ws`, expected: "bypass" },
    { name: "bypass mcp", url: `${ORIGIN}/mcp`, expected: "bypass" },
    { name: "bypass download", url: `${ORIGIN}/downloads/qotion.mcpb`, expected: "bypass" },
    { name: "bypass oauth2", url: `${ORIGIN}/oauth2/token`, expected: "bypass" },
    { name: "bypass well-known", url: `${ORIGIN}/.well-known/oauth-authorization-server`, expected: "bypass" },
    { name: "bypass sw.js", url: `${ORIGIN}/sw.js`, expected: "bypass" },
    { name: "bypass POST /", url: `${ORIGIN}/`, method: "POST", expected: "bypass" },
    { name: "bypass cross-origin", url: "https://cdn.example/assets/a-123.js", expected: "bypass" },
    { name: "navigation /u/0/w/a", url: `${ORIGIN}/u/0/w/a`, mode: "navigate", expected: "navigation" },
    { name: "static-immutable /assets/a-123.js", url: `${ORIGIN}/assets/a-123.js`, expected: "static-immutable" },
    { name: "static /src/main.tsx", url: `${ORIGIN}/src/main.tsx`, expected: "static" },
    { name: "static /@vite/client", url: `${ORIGIN}/@vite/client`, expected: "static" },
    { name: "static /favicon.ico", url: `${ORIGIN}/favicon.ico`, expected: "static" },
    { name: "static font .woff2", url: `${ORIGIN}/fonts/inter.woff2`, expected: "static" },
  ];

  it.each(cases)("$name → $expected", ({ url, method = "GET", mode = "cors", expected }) => {
    expect(
      classify({
        url: new URL(url),
        method,
        mode,
        origin: ORIGIN,
      }),
    ).toBe(expected);
  });
});

describe("classify keepalive writes", () => {
  const view = new URL(`${ORIGIN}/api/v1/workspaces/w1/views/v1`);
  it("relays a same-origin write that must outlive its page, and nothing else", () => {
    const base = { url: view, mode: "cors", origin: ORIGIN, keepalive: true };
    expect(classify({ ...base, method: "PUT" })).toBe("relay");
    expect(classify({ ...base, method: "GET" })).toBe("bypass");
    expect(classify({ ...base, method: "PUT", keepalive: false })).toBe("bypass");
    expect(classify({ ...base, method: "POST", url: new URL("https://cdn.example/x") })).toBe("bypass");
  });
});

describe("isCacheableResponse", () => {
  it("accepts ok basic responses and rejects opaque/error responses", () => {
    expect(isCacheableResponse({ ok: true, type: "basic" })).toBe(true);
    expect(isCacheableResponse({ ok: false, type: "basic" })).toBe(false);
    expect(isCacheableResponse({ ok: true, type: "cors" })).toBe(false);
    expect(isCacheableResponse({ ok: true, type: "opaque" })).toBe(false);
  });
});

describe("cacheName", () => {
  it("prefixes build id with tn-shell-", () => {
    expect(cacheName("abc123")).toBe("tn-shell-abc123");
  });
});
