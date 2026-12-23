import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fastifyStatic from "@fastify/static";
import type { FastifyInstance, FastifyPluginAsync } from "fastify";
import fp from "fastify-plugin";
import { canonicalPath, isApiPath, isWellKnownPath } from "./path.ts";

/** apps/web — the web app's Vite root. */
export const DEFAULT_WEB_ROOT = fileURLToPath(new URL("../../../web/", import.meta.url));

export interface WebOptions {
  mode: "dev" | "prod" | "off";
  webRoot: string;
  /** Built static web directory for prod mode; defaults to `path.join(webRoot, "dist")`. */
  webDistDir?: string;
  host: string;
  hmrPort: number | false;
  /** Vite's cache dir for this server instance. Never the shared node_modules/.vite. */
  cacheDir: string;
}

const isSourceMap = (pathname: string): boolean => pathname.endsWith(".map");
// A missing download must 404, never turn into index.html saved under the file's name.
const isDownload = (pathname: string): boolean => pathname.startsWith("/downloads/");

function resolveDistDir(opts: Pick<WebOptions, "webRoot" | "webDistDir">): string {
  return opts.webDistDir ?? path.join(opts.webRoot, "dist");
}

/** Reads the built `index.html` from `webDistDir ?? <webRoot>/dist` for CSP script hashing. */
export function readIndexHtml(opts: Pick<WebOptions, "webRoot" | "webDistDir">): string {
  return fs.readFileSync(path.join(resolveDistDir(opts), "index.html"), "utf8");
}

// Why `vite` is imported dynamically: it is a dev dependency; the prod branch must not load it.
async function registerDev(app: FastifyInstance, opts: WebOptions): Promise<void> {
  const { createServer } = await import("vite");
  const vite = await createServer({
    root: opts.webRoot,
    configFile: path.join(opts.webRoot, "vite.config.ts"),
    appType: "spa",
    cacheDir: opts.cacheDir,
    logLevel: "warn",
    server: {
      middlewareMode: true,
      hmr: opts.hmrPort === false ? false : { port: opts.hmrPort, host: opts.host },
      // No HMR → nobody listens for file changes; skip the watcher.
      watch: opts.hmrPort === false ? null : {},
    },
  });
  app.addHook("onClose", async () => {
    await vite.close();
  });
  // Same routing as prod: one catch-all, so every specific Fastify route (/healthz, /mcp, /api/*, …)
  // wins over Vite. Vite only sees what no route claimed.
  app.route({
    method: ["GET", "HEAD"],
    url: "/*",
    handler: (req, reply) => {
      const pathname = canonicalPath(req.url);
      if (isApiPath(pathname) || isWellKnownPath(pathname)) return reply.callNotFound();
      reply.hijack();
      vite.middlewares(req.raw, reply.raw, () => {
        reply.raw.statusCode = 404;
        reply.raw.end();
      });
    },
  });
}

async function registerProd(app: FastifyInstance, opts: WebOptions): Promise<void> {
  const root = resolveDistDir(opts);
  // wildcard: false → one route per built file; never register .map routes; the catch-all below is the SPA fallback.
  await app.register(fastifyStatic, { root, wildcard: false, globIgnore: ["**/*.map"] });
  app.get("/*", async (req, reply) => {
    const pathname = canonicalPath(req.url);
    if (isApiPath(pathname) || isWellKnownPath(pathname) || isSourceMap(pathname) || isDownload(pathname)) {
      return reply.callNotFound();
    }
    return reply.sendFile("index.html");
  });
}

async function web(app: FastifyInstance, opts: WebOptions): Promise<void> {
  switch (opts.mode) {
    case "dev":
      return registerDev(app, opts);
    case "prod":
      return registerProd(app, opts);
    case "off":
      return;
    default:
      return assertNever(opts.mode);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unexpected web mode: ${String(value)}`);
}

// fastify-plugin: the SPA routes must live on the root instance, so the root not-found handler
// and every later route see them.
export const webPlugin: FastifyPluginAsync<WebOptions> = fp(web, {
  name: "tn-web",
});
