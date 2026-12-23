import { ApiError, OpenApiDocument } from "@tn/core/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import { renderApiDocs } from "../../scripts/gen-api-docs.ts";
import { buildTestApp } from "../../test/harness/app.ts";

const FULL_APP_HOOK_TIMEOUT_MS = 60_000;

/** The spec snapshot is the production surface: no test routes, no outbox, docs off the web. */
const PROD_LIKE = {
  NODE_ENV: "production",
  APP_URL: "https://notes.example.test",
  TEST_AUTH: undefined,
  MAILER: "none",
  WEB_MODE: "off",
};

const Operation = z.looseObject({
  operationId: z.string(),
  summary: z.string().min(1),
  description: z.string().min(1),
  security: z.array(z.unknown()),
  responses: z.record(z.string(), z.unknown()),
});
const Spec = z.looseObject({ paths: z.record(z.string(), z.record(z.string(), z.unknown())) });
const METHODS = ["get", "post", "put", "patch", "delete"];

function operationsOf(spec: unknown): Array<{ method: string; path: string; op: z.infer<typeof Operation> }> {
  return Object.entries(Spec.parse(spec).paths).flatMap(([path, item]) =>
    Object.entries(item)
      .filter(([method]) => METHODS.includes(method))
      .map(([method, raw]) => ({ method, path, op: Operation.parse(raw) })),
  );
}

describe("getOpenApi", () => {
  let app: FastifyInstance;
  // Full-app build/close takes ~0.2s alone but exceeds vitest's 10s hook default when the whole
  // suite shares the machine and Postgres; the explicit budget covers that contention, not a hang.
  beforeAll(async () => {
    app = await buildTestApp({ full: { env: PROD_LIKE } });
  }, FULL_APP_HOOK_TIMEOUT_MS);
  afterAll(async () => {
    await app.close();
  }, FULL_APP_HOOK_TIMEOUT_MS);

  it("serves the OpenAPI document and matches the committed snapshot", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/openapi.json",
    });
    expect(res.statusCode).toBe(200);
    const spec = OpenApiDocument.parse(res.json());
    expect(spec.openapi).toBe("3.1.0");
    await expect(`${JSON.stringify(spec, null, 2)}\n`).toMatchFileSnapshot("../../openapi.v1.json");
    await expect(renderApiDocs(spec)).toMatchFileSnapshot("../../../../docs/api/v1.md");
  });

  it("documents every operation: security, summary, description, example, 429, and 403 + 415 on writes (S2-08)", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/openapi.json" });
    const operations = operationsOf(res.json());
    expect(operations.length).toBeGreaterThan(8);
    for (const { method, path, op } of operations) {
      const where = `${method.toUpperCase()} ${path}`;
      const statuses = Object.keys(op.responses);
      expect(statuses, where).toContain("429");
      if (method !== "get") expect(statuses, where).toEqual(expect.arrayContaining(["403", "415"]));
      const ok = Object.entries(op.responses).find(([code]) => code.startsWith("2") || code === "302");
      expect(ok, `${where} has a success response`).toBeDefined();
      // A redirect, a 204 or a binary download (file bytes, documented by `format: binary`) has no JSON body to exemplify.
      const exempt = ok?.[0] === "302" || ok?.[0] === "204" || JSON.stringify(ok?.[1]).includes('"format":"binary"');
      if (!exempt) expect(JSON.stringify(op), `${where} has an example`).toMatch(/"example"|"examples"/);
    }
  });

  it("ships no test-only operation in the production surface", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/openapi.json" });
    const paths = operationsOf(res.json()).map((o) => o.path);
    expect(paths.filter((p) => p.startsWith("/api/test/"))).toEqual([]);
  });

  it("serves the Scalar reference page as HTML (bare path redirects to the slash form)", async () => {
    const bare = await app.inject({ method: "GET", url: "/api/docs" });
    expect(bare.statusCode).toBe(301);
    expect(bare.headers["location"]).toBe("/api/docs/");
    const res = await app.inject({ method: "GET", url: "/api/docs/" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/html");
    // Vendor defaults (telemetry, remote proxy, MCP/SDK tools, test client) stay off; no absolute URLs.
    expect(res.body).toContain('"telemetry": false');
    expect(res.body).toContain('"showDeveloperTools": "never"');
    expect(res.body).toContain('"hideClientButton": true');
    expect(res.body).not.toMatch(/https?:\/\//);
    const script = await app.inject({
      method: "GET",
      url: "/api/docs/js/scalar.js",
    });
    expect(script.statusCode).toBe(200);
  });

  it("serves no /api/docs when apiDocs is off (404 ApiError)", async () => {
    const off = await buildTestApp({ apiDocs: false });
    try {
      for (const url of ["/api/docs", "/api/docs/"]) {
        const res = await off.inject({ method: "GET", url });
        expect(res.statusCode).toBe(404);
        expect(ApiError.parse(res.json()).error.code).toBe("NOT_FOUND");
      }
    } finally {
      await off.close();
    }
  });
});
