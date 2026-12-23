import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { FastifyInstance, FastifyPluginAsync } from "fastify";
import { buildApp } from "../../src/app.ts";
import { createDb } from "../../src/db/client.ts";
import { loadEnv, type Env } from "../../src/env.ts";
import { buildBase } from "../../src/http/base.ts";
import { createPgBossJobs } from "../../src/infra/jobs/pgboss.ts";
import { DEFAULT_WEB_ROOT, type WebOptions } from "../../src/http/web.ts";
import { TEST_SECRET_ENV } from "./test-env.ts";

/** A plugin plus the options (and optional route prefix) it is registered with. */
export interface TestPlugin {
  plugin: FastifyPluginAsync<never>;
  opts?: object;
  prefix?: string;
}

// Each plugin brings its own options type, which a mixed list cannot keep, so entries are loosely typed
// and the options go to Fastify as-is (a wrong option shape fails inside the plugin, not here).
async function registerTestPlugin(app: FastifyInstance, entry: TestPlugin): Promise<void> {
  const options = { ...entry.opts, ...(entry.prefix === undefined ? {} : { prefix: entry.prefix }) };
  await app.register(entry.plugin, options as never);
}

/**
 * The composition root over the test database. The harness owns the jobs port so that it can stop the workers
 * before it ends their pool: onClose hooks run last-registered first, and a pg pool that ends with callers
 * still waiting never answers them, which left the workers (and so app.close()) hanging.
 */
async function buildFull(env: Env, web: WebOptions): Promise<FastifyInstance> {
  const db = createDb({ databaseUrl: env.databaseUrl, dbPoolSize: 2 });
  const jobs = createPgBossJobs({ pool: db.pool, connectionString: env.databaseUrl });
  await jobs.start();
  const app = await buildApp({ env, db, logger: false, web, ports: { jobs } });
  app.addHook("onClose", async () => {
    await jobs.stop();
    await db.close();
  });
  return app;
}

export interface TestAppOptions {
  /** Extra plugins a wave turn tests without touching app.ts. */
  plugins?: TestPlugin[];
  /** Web serving mode; default "off". */
  web?: WebOptions["mode"];
  /** Default true. */
  apiDocs?: boolean;
  /** Vite cache dir; default a fresh temp dir removed on close. A given dir is the caller's to remove. */
  cacheDir?: string;
  /** Build the whole composition root (`buildApp`) over the test database instead of the bare base. */
  full?: { env?: Record<string, string | undefined> };
}

/**
 * Default: the bare HTTP base (`buildBase`: errors, OpenAPI, not-found, optional web) plus
 * `plugins`, ready() and un-listened; drive it with `app.inject()`. With `full`, the real
 * composition root with a test env.
 */
export async function buildTestApp(opts: TestAppOptions = {}): Promise<FastifyInstance> {
  const env = loadEnv({
    NODE_ENV: "test",
    DATABASE_URL: loadEnv().databaseUrl,
    LOG_LEVEL: "warn",
    WEB_MODE: opts.web ?? "off",
    API_DOCS: (opts.apiDocs ?? true) ? "on" : "off",
    ...TEST_SECRET_ENV,
    ...opts.full?.env,
  });
  const ownCacheDir = opts.cacheDir === undefined;
  const cacheDir = opts.cacheDir ?? fs.mkdtempSync(path.join(os.tmpdir(), "tn-web-test-"));
  const web: WebOptions = { mode: env.webMode, webRoot: DEFAULT_WEB_ROOT, host: env.host, hmrPort: false, cacheDir };
  const app =
    opts.full === undefined ? await buildBase({ logger: false, web, apiDocs: env.apiDocs }) : await buildFull(env, web);
  // Registered after the web plugin, so this runs before its vite.close() (onClose runs last-registered first).
  if (ownCacheDir) app.addHook("onClose", async () => fs.rmSync(cacheDir, { recursive: true, force: true }));
  for (const entry of opts.plugins ?? []) await registerTestPlugin(app, entry);
  await app.ready();
  return app;
}
