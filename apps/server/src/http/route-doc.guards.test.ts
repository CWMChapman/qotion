import { ApiError, type KnownErrorCode } from "@tn/core/contracts";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { buildTestApp } from "../../test/harness/app.ts";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { errorsPlugin } from "./errors.ts";
import { openapiPlugin } from "./openapi.ts";
import { API_TAGS, RouteDocError, routeSchema, type RouteAuth } from "./route-doc.ts";

const handler = async () => ({});
const DOC: {
  summary: string;
  description: string;
  tags: [string];
  auth: RouteAuth;
  errors: KnownErrorCode[];
} = {
  summary: "Summary",
  description: "A description that is long enough.",
  tags: ["meta"],
  auth: "public",
  errors: [],
};

describe("routeSchema guards", () => {
  async function bareApp(): Promise<FastifyInstance> {
    const bare = Fastify();
    await bare.register(openapiPlugin, { apiDocs: false });
    return bare;
  }

  it("an /api/v1 route without routeSchema fails registration with ROUTE_WITHOUT_DOCS", async () => {
    const bare = await bareApp();
    expect(() => bare.get("/api/v1/__probe/raw", handler)).toThrow(
      expect.objectContaining({
        name: "RouteDocError",
        code: "ROUTE_WITHOUT_DOCS",
      }),
    );
    await bare.close();
  });

  it("boot fails through the real app wiring", async () => {
    await expect(
      buildTestApp({
        plugins: [
          {
            plugin: async (p) => void p.get("/raw", handler),
            prefix: "/api/v1",
          },
        ],
      }),
    ).rejects.toMatchObject({ code: "ROUTE_WITHOUT_DOCS" });
  });

  // Object.assign keeps the identity routeSchema() returned, so only `hide` can trip the guard.
  const hiddenSchema = () =>
    Object.assign(
      routeSchema({
        ...DOC,
        operationId: "hiddenOp",
        response: {
          status: 200,
          schema: z.object({}),
          description: "ok",
          example: {},
        },
      }),
      { hide: true },
    );

  const borrowed = () => ({ operationId: "getOpenApi" });
  it.each([
    {
      name: "a hidden documented route",
      method: "get",
      url: "/api/v1/hidden",
      schema: hiddenSchema,
      code: "INVALID_ROUTE_DOC",
    },
    {
      name: "the exact /api/v1 path",
      method: "get",
      url: "/api/v1",
      schema: () => ({}),
      code: "ROUTE_WITHOUT_DOCS",
    },
    {
      name: "a different case",
      method: "get",
      url: "/API/v1/x",
      schema: () => ({}),
      code: "ROUTE_WITHOUT_DOCS",
    },
    {
      name: "another /api tree",
      method: "get",
      url: "/api/internal/x",
      schema: () => ({}),
      code: "ROUTE_WITHOUT_DOCS",
    },
    {
      name: "a borrowed operationId on GET",
      method: "get",
      url: "/api/v1/borrowed",
      schema: borrowed,
      code: "ROUTE_WITHOUT_DOCS",
    },
    {
      name: "a borrowed operationId on HEAD",
      method: "head",
      url: "/api/v1/zz",
      schema: borrowed,
      code: "ROUTE_WITHOUT_DOCS",
    },
  ] as const)("rejects $name", async ({ method, url, schema, code }) => {
    const bare = await bareApp();
    expect(() => bare[method](url, { schema: schema() }, handler)).toThrow(expect.objectContaining({ code }));
    await bare.close();
  });

  it("rejects one operation registered for several methods", async () => {
    const bare = await bareApp();
    const schema = routeSchema({
      ...DOC,
      operationId: "multiMethod",
      response: {
        status: 200,
        schema: z.object({}),
        description: "ok",
        example: {},
      },
    });
    expect(() =>
      bare.route({
        method: ["GET", "POST"],
        url: "/api/v1/multi",
        schema,
        handler,
      }),
    ).toThrow(expect.objectContaining({ code: "INVALID_ROUTE_DOC" }));
    await bare.close();
  });

  it("rejects the same operationId on two routes", async () => {
    const bare = await bareApp();
    const schema = routeSchema({
      ...DOC,
      operationId: "dupOp",
      response: {
        status: 200,
        schema: z.object({}),
        description: "ok",
        example: {},
      },
    });
    bare.get("/api/v1/dup-a", { schema }, handler);
    expect(() => bare.get("/api/v1/dup-b", { schema }, handler)).toThrow(
      expect.objectContaining({ code: "DUPLICATE_OPERATION_ID" }),
    );
    await bare.close();
  });

  it("a route outside the guarded scope needs no docs", async () => {
    const bare = Fastify();
    await bare.register(openapiPlugin, { apiDocs: false });
    expect(() => bare.get("/not-guarded", async () => ({}))).not.toThrow();
    await bare.close();
  });

  it("/healthz and /readyz without docs are rejected by the guard (auth scope)", async () => {
    for (const url of ["/healthz", "/readyz"]) {
      const bare = Fastify();
      await bare.register(openapiPlugin, { apiDocs: false });
      expect(() => bare.get(url, async () => ({}))).toThrow(
        expect.objectContaining({ code: "ROUTE_WITHOUT_DOCS" }),
      );
      await bare.close();
    }
  });

  it.each(["oauth", "api-tokens", "mcp"])("accepts the MCP tag %s", (tag) => {
    expect(API_TAGS).toHaveProperty(tag);
    expect(() =>
      routeSchema({
        operationId: "goodId",
        summary: "Summary",
        description: "A description that is long enough.",
        tags: [tag],
        auth: "public",
        response: { status: 200, schema: z.object({}), description: "ok", example: {} },
        errors: [],
      }),
    ).not.toThrow();
  });

  it("rejects a response example that does not parse with its schema", () => {
    expect(() =>
      routeSchema({
        operationId: "badExample",
        summary: "Bad example",
        description: "A route whose example violates its own schema.",
        tags: ["meta"],
        auth: "public",
        response: {
          status: 200,
          schema: z.object({ n: z.number() }),
          description: "n",
          example: { n: Number.NaN },
        },
        errors: [],
      }),
    ).toThrowError(RouteDocError);
  });

  it.each([
    ["operationId not camelCase", { operationId: "Bad_id" }],
    ["summary over 80 chars", { summary: "x".repeat(81) }],
    ["description under 20 chars", { description: "too short" }],
    ["undeclared tag", { tags: ["nope"] satisfies [string] }],
  ])("rejects %s", (_name, override) => {
    expect(() =>
      routeSchema({
        operationId: "goodId",
        summary: "Summary",
        description: "A description that is long enough.",
        tags: ["meta"],
        auth: "public",
        response: {
          status: 200,
          schema: z.object({}),
          description: "ok",
          example: {},
        },
        errors: [],
        ...override,
      }),
    ).toThrowError(RouteDocError);
  });

  it("a response that fails its schema is a 500 INTERNAL without Zod text", async () => {
    const bare = Fastify();
    await bare.register(errorsPlugin);
    await bare.register(openapiPlugin, { apiDocs: false });
    bare.withTypeProvider<ZodTypeProvider>().get(
      "/api/v1/badResponse",
      {
        schema: routeSchema({
          ...DOC,
          operationId: "badResponse",
          response: {
            status: 200,
            schema: z.object({ n: z.number() }),
            description: "n",
            example: { n: 1 },
          },
        }),
      },
      // Deliberately violates the response schema (checked at serialization time).
      async () => ({ n: "x" }),
    );
    const res = await bare.inject({
      method: "GET",
      url: "/api/v1/badResponse",
    });
    expect(res.statusCode).toBe(500);
    expect(ApiError.parse(res.json()).error.code).toBe("INTERNAL");
    expect(res.body).not.toMatch(/zod|expected|number/i);
    await bare.close();
  });

  it("a thrown error carrying a 4xx status keeps it with a fixed body", async () => {
    const bare = Fastify();
    await bare.register(errorsPlugin);
    bare.get("/limited", async () => {
      throw Object.assign(new Error("db password=x"), { statusCode: 429 });
    });
    const res = await bare.inject({ method: "GET", url: "/limited" });
    expect(res.statusCode).toBe(429);
    expect(ApiError.parse(res.json()).error.code).toBe("RATE_LIMITED");
    expect(res.body).not.toContain("password");
    await bare.close();
  });

  it("an unexpected handler error is a 500 INTERNAL body without details", async () => {
    const bare = Fastify();
    await bare.register(errorsPlugin);
    bare.get("/boom", async () => {
      throw new Error("select * from secrets");
    });
    const res = await bare.inject({ method: "GET", url: "/boom" });
    expect(res.statusCode).toBe(500);
    const body = ApiError.parse(res.json());
    expect(body.error).toMatchObject({
      code: "INTERNAL",
      message: "Internal error",
    });
    expect(res.body).not.toContain("secrets");
    await bare.close();
  });
});
