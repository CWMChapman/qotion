import { ApiError, PageId } from "@tn/core/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance, FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { buildTestApp } from "../../test/harness/app.ts";
import { probeRoutes } from "../../test/harness/probe-routes.ts";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { API_TAGS, routeSchema } from "./route-doc.ts";

const PROBE_ID = "00000000-0000-4000-8000-000000000001";
const METHODS = ["get", "put", "post", "delete", "patch"] as const;

interface Operation {
  operationId: string;
  summary: string;
  description: string;
  tags: string[];
  security?: unknown;
  parameters?: unknown[];
  requestBody?: unknown;
  responses: Record<
    string,
    {
      description?: string;
      content?: Record<string, { schema?: unknown; example?: unknown }>;
    }
  >;
}

const Op = z.looseObject({
  operationId: z.string(),
  summary: z.string(),
  description: z.string(),
  tags: z.array(z.string()),
  security: z.unknown(),
  parameters: z.array(z.unknown()).optional(),
  requestBody: z.unknown().optional(),
  responses: z.record(
    z.string(),
    z.looseObject({
      description: z.string().optional(),
      content: z.record(z.string(), z.looseObject({})).optional(),
    }),
  ),
});
const Spec = z.looseObject({
  paths: z.record(z.string(), z.record(z.string(), z.unknown())),
  components: z.looseObject({ schemas: z.record(z.string(), z.unknown()) }),
});

function refsOf(node: unknown): string[] {
  const prefix = "#/components/schemas/";
  if (Array.isArray(node)) return node.flatMap(refsOf);
  if (typeof node !== "object" || node === null) return [];
  return Object.entries(node).flatMap(([key, value]) =>
    key === "$ref" && typeof value === "string" && value.startsWith(prefix)
      ? [value.slice(prefix.length)]
      : refsOf(value),
  );
}

function operationsOf(raw: unknown): Operation[] {
  const spec = Spec.parse(raw);
  const ops: Operation[] = [];
  for (const item of Object.values(spec.paths)) {
    for (const method of METHODS) {
      if (item[method] !== undefined) ops.push(Op.parse(item[method]));
    }
  }
  return ops;
}

function expectDocumentedText(op: Operation): void {
  const where = op.operationId;
  expect(op.summary.length, where).toBeGreaterThan(0);
  expect(op.summary.length, where).toBeLessThanOrEqual(80);
  expect(op.description.length, where).toBeGreaterThanOrEqual(20);
  expect(op.tags.length, where).toBeGreaterThan(0);
  for (const tag of op.tags) expect(Object.keys(API_TAGS), where).toContain(tag);
  expect(op.security, where).toBeDefined();
}

const BINARY_SCHEMA = { type: "string", format: "binary" };

/** A binary 200 documents a non-JSON media type typed `format: binary`; it has no JSON schema or example. */
function expectBinarySuccess(op: Operation, status: string): void {
  const content = op.responses[status]?.content ?? {};
  const types = Object.keys(content);
  expect(types.length, `${op.operationId} ${status} media types`).toBe(1);
  expect(types, op.operationId).not.toContain("application/json");
  const media = content[types[0] ?? ""];
  expect(media?.schema, op.operationId).toMatchObject(BINARY_SCHEMA);
  expect(op.responses[status]?.description?.length, `${op.operationId} binary description`).toBeGreaterThan(0);
}

function expectSuccessResponses(op: Operation, statuses: string[]): void {
  const success = statuses.filter((s) => s.startsWith("2"));
  expect(success.length, op.operationId).toBeGreaterThanOrEqual(1);
  for (const s of success) {
    if (s === "204") {
      expect(op.responses[s]?.content, `${op.operationId} 204 has no body`).toBeUndefined();
      continue;
    }
    const json = op.responses[s]?.content?.["application/json"];
    if (json === undefined) {
      expectBinarySuccess(op, s);
      continue;
    }
    expect(json.schema, op.operationId).toBeDefined();
    expect(json.example, op.operationId).toBeDefined();
  }
}

/** A raw request body is a single non-JSON media type typed `format: binary`. */
function expectRawRequestBody(op: Operation): void {
  const parsed = z.object({ content: z.record(z.string(), z.looseObject({ schema: z.unknown() })) }).safeParse(op.requestBody);
  if (!parsed.success) return;
  for (const [type, media] of Object.entries(parsed.data.content)) {
    if (type !== "application/json") expect(media.schema, `${op.operationId} ${type}`).toMatchObject(BINARY_SCHEMA);
  }
}

/** A request body that is only raw bytes cannot fail validation, so it adds no 400. */
function isRawBody(op: Operation): boolean {
  const parsed = z.object({ content: z.record(z.string(), z.unknown()) }).safeParse(op.requestBody);
  return parsed.success && !("application/json" in parsed.data.content);
}

function hasValidatedInput(op: Operation): boolean {
  return (op.parameters?.length ?? 0) > 0 || (op.requestBody !== undefined && !isRawBody(op));
}

function expectRedirects(op: Operation, statuses: string[]): void {
  for (const s of statuses.filter((st) => st.startsWith("3"))) {
    expect(op.responses[s]?.content?.["application/json"]?.schema, `${op.operationId} ${s}`).toEqual({ $ref: "#/components/schemas/Redirect" });
  }
}

function expectResponses(op: Operation): void {
  const where = op.operationId;
  const statuses = Object.keys(op.responses);
  expectSuccessResponses(op, statuses);
  expectRedirects(op, statuses);
  const errors = statuses.filter((s) => !s.startsWith("2") && !s.startsWith("3"));
  expect(errors.length, where).toBeGreaterThanOrEqual(1);
  for (const s of errors) {
    expect(op.responses[s]?.content?.["application/json"]?.schema, `${where} ${s}`).toEqual({
      $ref: "#/components/schemas/ApiError",
    });
    expect(op.responses[s]?.description, `${where} ${s}`).toMatch(/^[A-Z_]+(, [A-Z_]+)*$/);
  }
  expectRawRequestBody(op);
  if (hasValidatedInput(op)) expect(statuses, where).toContain("400");
  const isPublic = Array.isArray(op.security) && op.security.length === 0;
  if (!isPublic) expect(statuses, where).toContain("401");
}

// Binary variants (signedUpload + rawBody, device + binary 200 with a 302) must satisfy the same conformance rules.
const binaryProbeRoutes: FastifyPluginAsync = async (a) => {
  const typed = a.withTypeProvider<ZodTypeProvider>();
  typed.get(
    "/api/v1/__probe/blobs/:id",
    {
      schema: routeSchema({
        operationId: "getProbeBlob",
        summary: "Get a probe blob",
        description: "Test-only device route that streams fixed bytes, or redirects to storage.",
        tags: ["files"],
        auth: "device",
        params: z.object({ id: PageId }),
        response: { status: 200, binary: { contentType: "application/octet-stream", description: "The bytes" }, redirectStatus: 302 },
        errors: ["NOT_FOUND"],
      }),
    },
    async (_req, reply) => reply.type("application/octet-stream").send(Buffer.from("probe")),
  );
  typed.put(
    "/api/v1/__probe/blobs/:id",
    {
      schema: routeSchema({
        operationId: "putProbeBlob",
        summary: "Upload a probe blob",
        description: "Test-only signed upload route; the handler would check the device session and token.",
        tags: ["files"],
        auth: "signedUpload",
        method: "PUT",
        params: z.object({ id: PageId }),
        rawBody: { contentType: "application/octet-stream", description: "The file bytes" },
        response: { status: 204, description: "Stored" },
        errors: ["NOT_FOUND"],
      }),
    },
    async (_req, reply) => reply.code(204).send(),
  );
};

describe("route documentation", () => {
  let app: FastifyInstance;
  let spec: unknown;
  beforeAll(async () => {
    app = await buildTestApp({ plugins: [{ plugin: probeRoutes }, { plugin: binaryProbeRoutes }] });
    spec = (await app.inject({ method: "GET", url: "/api/v1/openapi.json" })).json();
  });
  afterAll(async () => {
    await app.close();
  });

  it("includes the probe routes in the served spec", () => {
    const ids = operationsOf(spec).map((o) => o.operationId);
    expect(ids).toEqual(
      expect.arrayContaining(["getOpenApi", "getProbeItem", "createProbeItem", "deleteProbeItem", "getProbeBlob", "putProbeBlob"]),
    );
  });

  it("every operation satisfies the documentation conformance rules", () => {
    const ops = operationsOf(spec);
    const ids = ops.map((o) => o.operationId);
    expect(new Set(ids).size).toBe(ids.length);
    for (const op of ops) {
      expectDocumentedText(op);
      expectResponses(op);
    }
  });

  it("registers only named component schemas", () => {
    const names = Object.keys(Spec.parse(spec).components.schemas);
    expect(names).toEqual(expect.arrayContaining(["ApiError", "ProbeItem", "ProbeItemBodyInput", "OpenApiDocument"]));
    for (const name of names) expect(name).not.toMatch(/^(def-|__)/);
  });

  it("publishes only component schemas that some operation reaches", () => {
    const parsed = Spec.parse(spec);
    const reachable = new Set<string>();
    const pending: unknown[] = [parsed.paths];
    while (pending.length > 0) {
      for (const name of refsOf(pending.pop())) {
        if (reachable.has(name)) continue;
        reachable.add(name);
        pending.push(parsed.components.schemas[name]);
      }
    }
    expect(Object.keys(parsed.components.schemas).filter((n) => !reachable.has(n))).toEqual([]);
    for (const name of reachable) expect(parsed.components.schemas, name).toHaveProperty(name);
  });

  it("a 204 probe serves an empty body and documents no content", async () => {
    const res = await app.inject({
      method: "DELETE",
      url: `/api/v1/__probe/items/${PROBE_ID}`,
    });
    expect(res.statusCode).toBe(204);
    expect(res.body).toBe("");
  });

  it("malformed and oversized URLs get the fixed ApiError body without echoing the path", async () => {
    for (const url of ["/api/v1/__probe/items/%E0%A4%A", `/api/v1/__probe/items/${"a".repeat(5000)}`]) {
      const res = await app.inject({ method: "GET", url });
      expect(res.statusCode, url.slice(0, 40)).toBeGreaterThanOrEqual(400);
      expect(res.statusCode, url.slice(0, 40)).toBeLessThan(500);
      ApiError.parse(res.json());
      expect(res.body).not.toContain("FST_ERR");
      expect(res.body).not.toContain("__probe");
    }
  });

  it("an oversized JSON body is 413 PAYLOAD_TOO_LARGE and a foreign media type 415", async () => {
    const big = await app.inject({
      method: "POST",
      url: "/api/v1/__probe/items",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ name: "x".repeat(1_500_000) }),
    });
    expect(big.statusCode).toBe(413);
    expect(ApiError.parse(big.json()).error.code).toBe("PAYLOAD_TOO_LARGE");
    const xml = await app.inject({
      method: "POST",
      url: "/api/v1/__probe/items",
      headers: { "content-type": "text/xml" },
      payload: "<a/>",
    });
    expect(xml.statusCode).toBe(415);
    expect(ApiError.parse(xml.json()).error.code).toBe("UNSUPPORTED_MEDIA_TYPE");
  });

  it("GET probe with a valid id returns the documented shape", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/__probe/items/${PROBE_ID}?verbose=true`,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ id: PROBE_ID, name: "Probe item" });
  });

  it("GET probe with a bad id is 400 VALIDATION_FAILED", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/__probe/items/not-a-uuid",
    });
    expect(res.statusCode).toBe(400);
    const body = ApiError.parse(res.json());
    expect(body.error.code).toBe("VALIDATION_FAILED");
    expect(body.error.message).toBe("Invalid request");
    expect(Array.isArray(body.error.details)).toBe(true);
  });

  it("POST probe with an invalid body is 400 VALIDATION_FAILED", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/__probe/items",
      payload: { name: "" },
    });
    expect(res.statusCode).toBe(400);
    expect(ApiError.parse(res.json()).error.code).toBe("VALIDATION_FAILED");
  });

  it("POST probe with a valid body is 201", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/__probe/items",
      payload: { name: "x" },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({ id: PROBE_ID, name: "x" });
  });

  it("unknown /api paths are 404 NOT_FOUND ApiError", async () => {
    const res = await app.inject({ method: "GET", url: "/api/nope" });
    expect(res.statusCode).toBe(404);
    expect(ApiError.parse(res.json()).error.code).toBe("NOT_FOUND");
  });
});
