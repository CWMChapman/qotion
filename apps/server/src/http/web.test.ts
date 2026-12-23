import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { FastifyInstance, FastifyPluginAsync } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { buildTestApp } from "../../test/harness/app.ts";
import { buildBase } from "./base.ts";
import { routeSchema } from "./route-doc.ts";
import { DEFAULT_WEB_ROOT, readIndexHtml } from "./web.ts";

// Other dev servers own their own Vite caches; a test must never re-optimize them.
const SHARED_DEPS_METADATA = path.join(DEFAULT_WEB_ROOT, "node_modules/.vite/deps/_metadata.json");

const HealthOut = z.object({ ok: z.boolean() }).meta({ id: "WebTestHealthOut" });

// A real Fastify route outside /api/ — must answer in dev exactly as it does in prod.
const healthz: FastifyPluginAsync = async (app) => {
  app.get(
    "/healthz",
    {
      schema: routeSchema({
        operationId: "webTestHealthz",
        summary: "Web test healthz",
        description: "Test route outside /api/ used to verify Vite does not shadow Fastify routes.",
        tags: ["ops"],
        auth: "public",
        response: { status: 200, schema: HealthOut, description: "OK", example: { ok: true } },
        errors: [],
      }),
    },
    async () => ({ ok: true }),
  );
};

function mtimeOrNull(file: string): number | null {
  return fs.existsSync(file) ? fs.statSync(file).mtimeMs : null;
}

describe("webPlugin (dev)", () => {
  let app: FastifyInstance;
  let cacheDir: string;
  const sharedBefore = mtimeOrNull(SHARED_DEPS_METADATA);

  beforeAll(async () => {
    cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), "tn-web-test-"));
    app = await buildTestApp({
      web: "dev",
      cacheDir,
      plugins: [{ plugin: healthz }],
    });
  }, 30_000);

  afterAll(async () => {
    await app.close();
    fs.rmSync(cacheDir, { recursive: true, force: true });
  });

  it("GET / → the app's index.html", async () => {
    const res = await app.inject({ method: "GET", url: "/" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toMatch(/^text\/html/);
    expect(res.body).toContain('id="root"');
  });

  it("GET a deep app URL → SPA fallback html", async () => {
    const res = await app.inject({ method: "GET", url: "/u/0/w/x/p/abc" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toMatch(/^text\/html/);
    expect(res.body).toContain('id="root"');
  });

  it("GET a module → transformed by Vite", async () => {
    const res = await app.inject({ method: "GET", url: "/src/app/main.tsx" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toMatch(/javascript/);
  });

  it.each([
    ["no Accept header", undefined],
    ["Accept: */*", "*/*"],
  ])("a Fastify route outside /api/ wins over Vite (%s)", async (_label, accept) => {
    const res = await app.inject({
      method: "GET",
      url: "/healthz",
      headers: accept === undefined ? {} : { accept },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toMatch(/^application\/json/);
    expect(res.json()).toEqual({ ok: true });
  });

  it("GET /api/nope → JSON 404, not the SPA", async () => {
    const res = await app.inject({ method: "GET", url: "/api/nope" });
    expect(res.statusCode).toBe(404);
    expect(res.headers["content-type"]).toMatch(/^application\/json/);
    expect(res.json()).toMatchObject({ error: { code: "NOT_FOUND", message: "Not found" } });
  });

  it("uses the given cache dir and leaves the shared Vite cache alone", () => {
    expect(fs.existsSync(cacheDir)).toBe(true);
    expect(fs.readdirSync(cacheDir).length).toBeGreaterThan(0);
    expect(mtimeOrNull(SHARED_DEPS_METADATA)).toBe(sharedBefore);
  });

  it.each(["/%2ewell-known/x", "/%61pi/nope", "/.well%2Dknown/x"])("GET %s → 404 (not Vite SPA)", async (url) => {
    const res = await app.inject({ method: "GET", url });
    expect(res.statusCode).toBe(404);
    expect(res.body).not.toContain("<html");
  });

  it.each(["/.well-known/oauth-authorization-server", "/.well-known/anything"])(
    "GET %s → 404 (not Vite SPA)",
    async (url) => {
      const res = await app.inject({ method: "GET", url });
      expect(res.statusCode).toBe(404);
    },
  );
});

describe("webPlugin (prod)", () => {
  let app: FastifyInstance;
  let distDir: string;

  beforeAll(async () => {
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "tn-web-dist-"));
    fs.writeFileSync(path.join(distDir, "index.html"), '<!doctype html><div id="root">prod</div>');
    fs.writeFileSync(path.join(distDir, "app.js"), "console.log('ok');");
    fs.writeFileSync(path.join(distDir, "app.js.map"), '{"version":3}');
    app = await buildBase({
      logger: false,
      apiDocs: false,
      web: {
        mode: "prod",
        webRoot: DEFAULT_WEB_ROOT,
        webDistDir: distDir,
        host: "127.0.0.1",
        hmrPort: false,
        cacheDir: distDir,
      },
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    fs.rmSync(distDir, { recursive: true, force: true });
  });

  it("readIndexHtml reads index.html from webDistDir", () => {
    expect(readIndexHtml({ webRoot: DEFAULT_WEB_ROOT, webDistDir: distDir })).toContain('id="root"');
  });

  it("GET / and SPA fallback serve index.html; GET /app.js serves built asset", async () => {
    const root = await app.inject({ method: "GET", url: "/" });
    expect(root.statusCode).toBe(200);
    expect(root.body).toContain("prod");

    const spa = await app.inject({ method: "GET", url: "/u/0/w/x" });
    expect(spa.statusCode).toBe(200);
    expect(spa.body).toContain("prod");

    const js = await app.inject({ method: "GET", url: "/app.js" });
    expect(js.statusCode).toBe(200);
    expect(js.body).toContain("console.log");
  });

  it.each(["/%2ewell-known/x", "/%61pi/nope"])("GET %s → 404, not index.html", async (url) => {
    const res = await app.inject({ method: "GET", url });
    expect(res.statusCode).toBe(404);
    expect(res.body).not.toContain("prod");
  });

  it("GET a missing /downloads file → 404, not index.html", async () => {
    const res = await app.inject({ method: "GET", url: "/downloads/qotion.mcpb" });
    expect(res.statusCode).toBe(404);
    expect(res.body).not.toContain("prod");
  });

  it("GET /app.js.map → 404 (never serves source maps)", async () => {
    const res = await app.inject({ method: "GET", url: "/app.js.map" });
    expect(res.statusCode).toBe(404);
  });

  it.each(["/.well-known/oauth-authorization-server", "/.well-known/anything"])(
    "GET %s → 404 (not index.html)",
    async (url) => {
      const res = await app.inject({ method: "GET", url });
      expect(res.statusCode).toBe(404);
    },
  );

  it("GET /api/nope → JSON 404", async () => {
    const res = await app.inject({ method: "GET", url: "/api/nope" });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: { code: "NOT_FOUND", message: "Not found" } });
  });
});
