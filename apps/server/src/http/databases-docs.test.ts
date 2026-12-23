import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { OpenApiDocument } from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp } from "../../test/harness/app.ts";
import { expectRoutesDocumented } from "../../test/harness/openapi.ts";

const PROD_LIKE = {
  NODE_ENV: "production",
  APP_URL: "https://notes.example.test",
  TEST_AUTH: undefined,
  MAILER: "none",
  WEB_MODE: "off",
};

const FULL_APP_HOOK_TIMEOUT_MS = 60_000;
const SNAPSHOT_PATH = fileURLToPath(new URL("../../openapi.v1.json", import.meta.url));
const METHODS = ["get", "post", "put", "patch", "delete"] as const;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

function filterSpecByTag(spec: Exclude<ReturnType<FastifyInstance["swagger"]>, string>, tag: string): Exclude<ReturnType<FastifyInstance["swagger"]>, string> {
  const paths: Record<string, Record<string, unknown>> = {};
  const rawPaths = isObj(spec.paths) ? spec.paths : {};
  for (const [path, item] of Object.entries(rawPaths)) {
    if (!isObj(item)) continue;
    const kept: Record<string, unknown> = {};
    for (const method of METHODS) {
      const op = item[method];
      if (!isObj(op)) continue;
      const tags = Array.isArray(op["tags"]) ? op["tags"] : [];
      if (tags.includes(tag)) kept[method] = op;
    }
    if (Object.keys(kept).length > 0) paths[path] = kept;
  }
  return { ...spec, paths };
}

describe("databases OpenAPI docs", () => {
  let app: FastifyInstance;

  // Full-app build/close is fast alone but can exceed vitest's 10s hook default under whole-suite
  // contention; the explicit budget covers that, not a hang.
  beforeAll(async () => {
    app = await buildTestApp({ full: { env: PROD_LIKE } });
  }, FULL_APP_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
  }, FULL_APP_HOOK_TIMEOUT_MS);

  it("documents all databases-tagged routes strictly", () => {
    const spec = app.swagger();
    if (typeof spec === "string") throw new Error("expected OpenAPI object");
    const filtered = filterSpecByTag(spec, "databases");
    const filteredApp = { swagger: () => filtered } as unknown as FastifyInstance;
    expectRoutesDocumented(filteredApp, "/api/v1/workspaces", { strict: true });
  });

  it("contains no /api/test/* paths in the spec", () => {
    const spec = app.swagger();
    if (typeof spec === "string") throw new Error("expected OpenAPI object");
    const paths = Object.keys(isObj(spec.paths) ? spec.paths : {});
    expect(paths.filter((p) => p.startsWith("/api/test/"))).toEqual([]);
  });

  it("serves GET /api/v1/openapi.json publicly (200) matching the committed snapshot", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/openapi.json" });
    expect(res.statusCode).toBe(200);
    const spec = OpenApiDocument.parse(res.json());
    const committed = OpenApiDocument.parse(JSON.parse(readFileSync(SNAPSHOT_PATH, "utf8")));
    expect(spec).toEqual(committed);
  });
});
