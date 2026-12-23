import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance, FastifyPluginAsync } from "fastify";
import fp from "fastify-plugin";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { buildTestApp } from "../../test/harness/app.ts";
import { routeSchema } from "./route-doc.ts";
import { assertUpgradeOrigin, inlineScriptHashes, securityPlugin, type SecurityOptions } from "./security.ts";
import { DEFAULT_WEB_ROOT } from "./web.ts";

const APP_ORIGIN = "http://localhost:4324";
const SAMPLE_HASH = "'sha256-sampleHashValueForTesting1234567890='";
const OkOut = z.object({ ok: z.boolean() }).meta({ id: "SecurityProbeOut" });
const EchoBody = z.object({ ok: z.boolean() }).meta({ id: "SecurityProbeBody" });

function makeProbePlugin(tag: "Off" | "Prod" | "Dev"): FastifyPluginAsync {
  return async (app) => {
    app.get(
      "/api/x",
      {
        schema: routeSchema({
          operationId: `securityProbeGet${tag}`,
          summary: "Security probe GET",
          description: "Probe route for security header assertions.",
          tags: ["ops"],
          auth: "public",
          response: { status: 200, schema: OkOut, description: "OK", example: { ok: true } },
          errors: [],
        }),
      },
      async () => ({ ok: true }),
    );
    app.post(
      "/api/x",
      {
        schema: routeSchema({
          operationId: `securityProbePost${tag}`,
          summary: "Security probe POST",
          description: "Probe route for Origin and Content-Type assertions.",
          tags: ["ops"],
          auth: "public",
          body: EchoBody,
          response: { status: 200, schema: OkOut, description: "OK", example: { ok: true } },
          errors: [],
        }),
      },
      async () => ({ ok: true }),
    );
    app.post(
      "/api/plain",
      {
        config: { allowContentTypes: ["text/plain"] },
        schema: routeSchema({
          operationId: `securityProbePlain${tag}`,
          summary: "Security probe plain POST",
          description: "Probe route allowing text/plain via config.allowContentTypes.",
          tags: ["ops"],
          auth: "public",
          response: { status: 200, schema: OkOut, description: "OK", example: { ok: true } },
          errors: [],
        }),
      },
      async () => ({ ok: true }),
    );
    app.post(
      "/api/optout",
      {
        config: { allowMissingOrigin: true },
        schema: routeSchema({
          operationId: `securityProbeOptOut${tag}`,
          summary: "Security probe Origin opt-out POST",
          description: "Probe route that accepts a missing Origin via config.allowMissingOrigin.",
          tags: ["ops"],
          auth: "public",
          body: EchoBody,
          response: { status: 200, schema: OkOut, description: "OK", example: { ok: true } },
          errors: [],
        }),
      },
      async () => ({ ok: true }),
    );
    app.get("/probe-public", async () => ({ ok: true }));
  };
}

function withSecurity(opts: SecurityOptions): FastifyPluginAsync {
  return fp(async (app) => {
    await app.register(securityPlugin, opts);
  });
}

describe("inlineScriptHashes", () => {
  it("extracts exactly 1 sha256 hash matching the apps/web/index.html boot script", () => {
    const html = fs.readFileSync(path.join(DEFAULT_WEB_ROOT, "index.html"), "utf8");
    const hashes = inlineScriptHashes(html);
    expect(hashes).toHaveLength(1);
    const match = html.match(/<script>([\s\S]*?)<\/script>/);
    expect(match).not.toBeNull();
    const expected = `'sha256-${crypto.createHash("sha256").update(match![1]!, "utf8").digest("base64")}'`;
    expect(hashes[0]).toBe(expected);
  });

  it.each([
    ["skips external src scripts and empty scripts", '<script src="/a.js"></script><script></script>', 0],
    ["hashes multiple inline scripts in order", "<script>a()</script><script>b()</script>", 2],
  ])("%s", (_label, html, count) => {
    expect(inlineScriptHashes(html)).toHaveLength(count);
  });
});

describe("securityPlugin (Origin, Content-Type, off-mode headers)", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildTestApp({
      apiDocs: true,
      plugins: [
        {
          plugin: withSecurity({
            appOrigin: APP_ORIGIN,
            webMode: "off",
            nodeEnv: "test",
            scriptHashes: [],
            hmr: null,
          }),
        },
        { plugin: makeProbePlugin("Off") },
      ],
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it("POST without Origin → 403 ORIGIN_REJECTED", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/x",
      headers: { "content-type": "application/json" },
      payload: { ok: true },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe("ORIGIN_REJECTED");
  });

  it("POST with foreign Origin → 403 ORIGIN_REJECTED", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/x",
      headers: { origin: "https://evil.example", "content-type": "application/json" },
      payload: { ok: true },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe("ORIGIN_REJECTED");
  });

  it.each(["/%61pi/x", "/ap%69/x", "/%41pi/x", "/%61%70%69/x"])(
    "POST %s (percent-encoded /api) with foreign Origin → 403 ORIGIN_REJECTED",
    async (url) => {
      const res = await app.inject({
        method: "POST",
        url,
        headers: { origin: "https://evil.example", "content-type": "application/json" },
        payload: { ok: true },
      });
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe("ORIGIN_REJECTED");
    },
  );

  it("POST /%61pi/x with right Origin + text/plain → 415; with JSON → 200", async () => {
    const plain = await app.inject({
      method: "POST",
      url: "/%61pi/x",
      headers: { origin: APP_ORIGIN, "content-type": "text/plain" },
      payload: "hello",
    });
    expect(plain.statusCode).toBe(415);
    const json = await app.inject({
      method: "POST",
      url: "/%61pi/x",
      headers: { origin: APP_ORIGIN, "content-type": "application/json" },
      payload: { ok: true },
    });
    expect(json.statusCode).toBe(200);
    expect(json.headers["cache-control"]).toBe("no-store");
  });

  it("a double-encoded /api path is classified as /api (fails closed)", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/%2561pi/x",
      headers: { origin: "https://evil.example", "content-type": "application/json" },
      payload: { ok: true },
    });
    expect(res.statusCode).toBe(403);
  });

  it("GET /%61pi/x has no-store and CORP like /api/x", async () => {
    const res = await app.inject({ method: "GET", url: "/%61pi/x" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["cross-origin-resource-policy"]).toBe("same-origin");
  });

  it("POST with right Origin + text/plain → 415 UNSUPPORTED_MEDIA_TYPE", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/x",
      headers: { origin: APP_ORIGIN, "content-type": "text/plain" },
      payload: "hello",
    });
    expect(res.statusCode).toBe(415);
    expect(res.json().error.code).toBe("UNSUPPORTED_MEDIA_TYPE");
  });

  it("POST with right Origin + application/json → 200", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/x",
      headers: { origin: APP_ORIGIN, "content-type": "application/json" },
      payload: { ok: true },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
  });

  it("POST with right Origin + allowContentTypes route config → 200", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/plain",
      headers: { origin: APP_ORIGIN, "content-type": "text/plain; charset=utf-8" },
      payload: "hello",
    });
    expect(res.statusCode).toBe(200);
  });

  it.each([
    { label: "allowMissingOrigin route, no Origin", url: "/api/optout", origin: undefined, status: 200 },
    { label: "allowMissingOrigin route, matching Origin", url: "/api/optout", origin: APP_ORIGIN, status: 200 },
    { label: "allowMissingOrigin route, foreign Origin", url: "/api/optout", origin: "http://evil.example", status: 403 },
    { label: "ordinary route, no Origin", url: "/api/x", origin: undefined, status: 403 },
    { label: "ordinary route, foreign Origin", url: "/api/x", origin: "http://evil.example", status: 403 },
  ])("Origin opt-out: $label -> $status", async ({ url, origin, status }) => {
    const res = await app.inject({
      method: "POST",
      url,
      headers: { ...(origin === undefined ? {} : { origin }), "content-type": "application/json" },
      payload: { ok: true },
    });
    expect(res.statusCode).toBe(status);
    if (status === 403) expect(res.json().error.code).toBe("ORIGIN_REJECTED");
  });

  it("allowMissingOrigin does not lift the JSON rule: no Origin + text/plain -> 415", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/optout",
      headers: { "content-type": "text/plain" },
      payload: "hello",
    });
    expect(res.statusCode).toBe(415);
  });

  it("GET /api/x has no-store, nosniff, no-referrer, COOP, CORP, CSP frame-ancestors 'none'", async () => {
    const res = await app.inject({ method: "GET", url: "/api/x" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["referrer-policy"]).toBe("no-referrer");
    expect(res.headers["cross-origin-opener-policy"]).toBe("same-origin");
    expect(res.headers["cross-origin-resource-policy"]).toBe("same-origin");
    expect(res.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(res.headers["strict-transport-security"]).toBeUndefined();
  });

  it("GET /probe-public has common security headers without /api/ no-store or CORP", async () => {
    const res = await app.inject({ method: "GET", url: "/probe-public" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["referrer-policy"]).toBe("no-referrer");
    expect(res.headers["cross-origin-opener-policy"]).toBe("same-origin");
    expect(res.headers["cache-control"]).toBeUndefined();
    expect(res.headers["cross-origin-resource-policy"]).toBeUndefined();
  });
});

describe("securityPlugin (prod + production CSP & HSTS, /api/docs carve-out)", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildTestApp({
      apiDocs: true,
      plugins: [
        {
          plugin: withSecurity({
            appOrigin: APP_ORIGIN,
            webMode: "prod",
            nodeEnv: "production",
            scriptHashes: [SAMPLE_HASH],
            hmr: null,
          }),
        },
        { plugin: makeProbePlugin("Prod") },
      ],
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it("prod CSP has sample hash, no 'unsafe-inline' in script-src, worker-src 'self', manifest-src 'self', and HSTS", async () => {
    const res = await app.inject({ method: "GET", url: "/api/x" });
    expect(res.statusCode).toBe(200);
    const csp = String(res.headers["content-security-policy"]);
    const scriptSrc = csp.split(";").find((d) => d.trim().startsWith("script-src "));
    expect(scriptSrc).toBeDefined();
    expect(scriptSrc).toContain(SAMPLE_HASH);
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(csp).toContain("worker-src 'self'");
    expect(csp).toContain("manifest-src 'self'");
    // Accepted risk: img-src allows https: until stricter file-proxy rules land.
    expect(csp).toContain("img-src 'self' data: blob: https:");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(res.headers["strict-transport-security"]).toContain("max-age=");
  });

  it("/api/docs (apiDocs on) CSP allows inline script only there", async () => {
    const res = await app.inject({ method: "GET", url: "/api/docs/" });
    expect(res.statusCode).toBe(200);
    const csp = String(res.headers["content-security-policy"]);
    const scriptSrc = csp.split(";").find((d) => d.trim().startsWith("script-src "));
    expect(scriptSrc).toContain("'unsafe-inline'");
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
    expect(csp).toContain("frame-ancestors 'none'");
  });
});

describe("securityPlugin (dev)", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildTestApp({
      apiDocs: false,
      plugins: [
        {
          plugin: withSecurity({
            appOrigin: APP_ORIGIN,
            webMode: "dev",
            nodeEnv: "development",
            scriptHashes: [],
            hmr: { host: "127.0.0.1", port: 4424 },
          }),
        },
        { plugin: makeProbePlugin("Dev") },
      ],
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it("dev sets no HSTS and includes HMR ws origin + 'unsafe-inline'", async () => {
    const res = await app.inject({ method: "GET", url: "/api/x" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["strict-transport-security"]).toBeUndefined();
    const csp = String(res.headers["content-security-policy"]);
    expect(csp).toContain("script-src 'self' 'unsafe-inline'");
    expect(csp).toContain("connect-src 'self' ws://127.0.0.1:4424");
  });
});

describe("securityPlugin (production, API-only)", () => {
  it("sends HSTS in production even with webMode off", async () => {
    const app = await buildTestApp({
      plugins: [
        {
          plugin: withSecurity({
            appOrigin: "https://notes.example.test",
            webMode: "off",
            nodeEnv: "production",
            scriptHashes: [],
            hmr: null,
          }),
        },
        { plugin: makeProbePlugin("Off") },
      ],
    });
    try {
      const res = await app.inject({ method: "GET", url: "/api/x" });
      expect(res.headers["strict-transport-security"]).toContain("max-age=");
    } finally {
      await app.close();
    }
  });
});

describe("assertUpgradeOrigin", () => {
  const refused = (origin: string | string[] | undefined, appUrl: string | undefined) =>
    expect(() => assertUpgradeOrigin({ headers: { origin }, server: { tnAppOrigin: appUrl } })).toThrow(
      expect.objectContaining({ code: "ORIGIN_REJECTED" }),
    );
  const allowed = (origin: string, appUrl: string) =>
    expect(() => assertUpgradeOrigin({ headers: { origin }, server: { tnAppOrigin: appUrl } })).not.toThrow();

  it.each([
    ["the exact origin", "https://app.example.com", "https://app.example.com"],
    ["APP_URL with a trailing slash", "https://app.example.com", "https://app.example.com/"],
    ["APP_URL with a path", "https://app.example.com", "https://app.example.com/notes/"],
    ["an explicit non-default port", "http://localhost:4324", "http://localhost:4324"],
    ["the default port spelled out by the URL parser", "https://app.example.com", "https://app.example.com:443"],
  ])("accepts %s", (_name, origin, appUrl) => allowed(origin, appUrl));

  it.each<[string, string | string[] | undefined]>([
    ["a missing Origin", undefined],
    ["a look-alike host that starts with the app host", "https://app.example.com.evil.com"],
    ["a URL that merely contains the app origin", "https://evil.com/https://app.example.com"],
    ["userinfo before the app host", "https://app.example.com@evil.com"],
    ["a trailing slash on the Origin header", "https://app.example.com/"],
    ["a path on the Origin header", "https://app.example.com/x"],
    ["another scheme", "http://app.example.com"],
    ["another port", "https://app.example.com:8443"],
    ["the opaque origin null", "null"],
    ["an empty string", ""],
    ["a different case host that is not canonical", "https://APP.example.com"],
    ["a repeated header", ["https://app.example.com", "https://app.example.com"]],
  ])("refuses %s", (_name, origin) => refused(origin, "https://app.example.com"));

  it("refuses everything when no app origin is configured (fail closed)", () => {
    refused("https://app.example.com", undefined);
  });

  it("securityPlugin publishes the origin it enforces", async () => {
    const app = await buildTestApp({
      plugins: [{ plugin: withSecurity({ appOrigin: APP_ORIGIN, webMode: "off", nodeEnv: "test", scriptHashes: [], hmr: null }) }],
    });
    try {
      expect(app.tnAppOrigin).toBe(APP_ORIGIN);
    } finally {
      await app.close();
    }
  });
});
