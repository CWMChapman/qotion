import { PageId } from "@tn/core/contracts";
import type { FastifyInstance, FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { buildTestApp } from "../../test/harness/app.ts";
import { expectRoutesDocumented } from "../../test/harness/openapi.ts";
import { startTestServer } from "../../test/harness/server.ts";
import { RouteDocError, documentedOperations, routeSchema } from "./route-doc.ts";

const Spec = z.looseObject({ paths: z.record(z.string(), z.record(z.string(), z.unknown())) });
const Op = z.looseObject({
  security: z.array(z.record(z.string(), z.array(z.string()))),
  requestBody: z.looseObject({ content: z.record(z.string(), z.looseObject({ schema: z.unknown() })) }).optional(),
  responses: z.record(
    z.string(),
    z.looseObject({
      description: z.string(),
          content: z.record(z.string(), z.looseObject({ schema: z.unknown() })).optional(),
    }),
  ),
});
const BINARY = { type: "string", format: "binary" };

const documented: FastifyPluginAsync = async (app) => {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  typed.put(
    "/api/v1/__m3/uploads/:id",
    {
      schema: routeSchema({
        operationId: "m3PutUpload",
        summary: "Upload bytes",
        description: "Test-only signed upload: the raw file bytes of one pending file.",
        tags: ["files"],
        auth: "signedUpload",
        method: "PUT",
        params: z.object({ id: PageId }),
        rawBody: { contentType: "application/octet-stream", description: "The file bytes" },
        response: { status: 204, description: "Stored" },
        errors: ["UPLOAD_EXPIRED"],
      }),
    },
    async (_req, reply) => reply.code(204).send(),
  );
  typed.get(
    "/api/v1/__m3/files/:id",
    {
      schema: routeSchema({
        operationId: "m3GetFile",
        summary: "Download a file",
        description: "Test-only device route: streams the bytes, or redirects to presigned storage.",
        tags: ["files"],
        auth: "device",
        params: z.object({ id: PageId }),
        response: {
          status: 200,
          binary: { contentType: "application/octet-stream", description: "The file bytes" },
          redirectStatus: 302,
        },
        errors: ["NOT_FOUND"],
      }),
    },
    async (_req, reply) => reply.type("application/octet-stream").send(Buffer.from("bytes")),
  );
};

/** Routes outside /api carry no boot guard, so they can be registered undocumented on purpose. */
const undocumented: FastifyPluginAsync = async (app) => {
  app.get("/m3-undoc/thing", async () => ({ ok: true }));
};

describe("page and file route documentation", () => {
  let app: FastifyInstance;
  let paths: z.infer<typeof Spec>["paths"];
  beforeAll(async () => {
    app = await buildTestApp({ plugins: [{ plugin: documented }, { plugin: undocumented }] });
    paths = Spec.parse((await app.inject({ method: "GET", url: "/api/v1/openapi.json" })).json()).paths;
  });
  afterAll(async () => {
    await app.close();
  });

  const op = (path: string, method: string) => Op.parse(paths[path]?.[method]);
  const codesOf = (o: z.infer<typeof Op>) => Object.values(o.responses).map((r) => r.description).join(", ");

  it("signedUpload + rawBody: octet-stream format: binary, session security, no ACCOUNT_* errors", () => {
    const put = op("/api/v1/__m3/uploads/{id}", "put");
    expect(put.security).toEqual([{ session: [] }]);
    expect(put.requestBody?.content).toEqual({ "application/octet-stream": { schema: expect.objectContaining(BINARY) } });
    const codes = codesOf(put);
    for (const code of ["ORIGIN_REJECTED", "UNSUPPORTED_MEDIA_TYPE", "PAYLOAD_TOO_LARGE", "RATE_LIMITED", "UNAUTHENTICATED", "UPLOAD_EXPIRED"]) {
      expect(codes).toContain(code);
    }
    expect(codes).not.toContain("ACCOUNT_");
    expect(put.responses["204"]?.content).toBeUndefined();
  });

  it("device + binary 200 (+302 Redirect): format: binary, no write errors, no ACCOUNT_*", () => {
    const get = op("/api/v1/__m3/files/{id}", "get");
    expect(get.security).toEqual([{ session: [] }]);
    expect(get.responses["200"]?.content).toEqual({ "application/octet-stream": { schema: expect.objectContaining(BINARY) } });
    // The served spec keeps only description + content of a response (the provider drops `headers`, as for the auth 302).
    expect(get.responses["302"]?.description).toContain("Location");
    expect(get.responses["302"]?.content).toEqual({ "application/json": { schema: { $ref: "#/components/schemas/Redirect" } } });
    const codes = codesOf(get);
    expect(codes).not.toContain("ACCOUNT_");
    expect(codes).not.toContain("ORIGIN_REJECTED");
    expect(codes).toContain("NOT_FOUND");
  });

  it("the registry remembers the binary shape and the declared errors", () => {
    expect(documentedOperations().get("m3GetFile")).toMatchObject({
      status: 200,
      binary: { contentType: "application/octet-stream" },
      redirectStatus: 302,
      errors: ["NOT_FOUND"],
      example: undefined,
    });
    expect(documentedOperations().get("m3PutUpload")?.rawBody?.contentType).toBe("application/octet-stream");
  });

  it("a binary route is served as bytes", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/__m3/files/00000000-0000-4000-8000-000000000001" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/octet-stream");
    expect(res.body).toBe("bytes");
  });

  describe("expectRoutesDocumented", () => {
    it("passes a documented route and fails an undocumented one, naming its URL", () => {
      // The upload route declares one non-automatic error; the file route likewise, so both pass.
      expect(() => expectRoutesDocumented(app, "/api/v1/__m3")).not.toThrow();
      expect(() => expectRoutesDocumented(app, "/m3-undoc")).toThrow("GET /m3-undoc/thing: not declared with routeSchema()");
    });

    it("fails a prefix with no routes, and does not match a longer sibling segment", () => {
      expect(() => expectRoutesDocumented(app, "/api/v1/__m")).toThrow("no routes are registered under /api/v1/__m");
    });

    it("fails a route that documents no error of its own", async () => {
      const bare = await buildTestApp({
        plugins: [
          {
            plugin: async (a) => {
              a.withTypeProvider<ZodTypeProvider>().get(
                "/api/v1/__m3/no-errors",
                {
                  schema: routeSchema({
                    operationId: "m3NoErrors",
                    summary: "No errors",
                    description: "Test-only route that documents no error of its own.",
                    tags: ["meta"],
                    auth: "public",
                    response: { status: 200, schema: z.object({}), description: "ok", example: {} },
                    errors: [],
                  }),
                },
                async () => ({}),
              );
            },
          },
        ],
      });
      try {
        expect(() => expectRoutesDocumented(bare, "/api/v1/__m3")).toThrow("GET /api/v1/__m3/no-errors: no documented (non-automatic) error");
      } finally {
        await bare.close();
      }
    });
  });

  describe("startTestServer", () => {
    it("listens on a free port of its own and answers real requests", async () => {
      const server = await startTestServer(await buildTestApp({ plugins: [{ plugin: documented }] }));
      try {
        expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
        expect(server.wsUrl).toBe(server.url.replace("http://", "ws://"));
        expect(server.origin).toBe(server.url);
        expect(Number(new URL(server.url).port)).toBeGreaterThan(0);
        const res = await fetch(`${server.url}/api/v1/openapi.json`);
        expect(res.status).toBe(200);
      } finally {
        await server.close();
      }
    });
  });

  describe("routeSchema guards for the page and file variants", () => {
    const base = {
      summary: "Summary",
      description: "A description that is long enough.",
      tags: ["files"] as ["files"],
      response: { status: 204 as const, description: "ok" },
      errors: [],
    };
    it.each([
      ["a signedUpload route that is not PUT", { ...base, operationId: "bad1", auth: "signedUpload" as const, method: "POST" as const }],
      ["a rawBody route that is a GET", { ...base, operationId: "bad2", auth: "device" as const, rawBody: { contentType: "text/plain", description: "x" } }],
      [
        "body and rawBody together",
        { ...base, operationId: "bad3", auth: "session" as const, method: "PUT" as const, body: z.object({}), rawBody: { contentType: "text/plain", description: "x" } },
      ],
    ])("%s → INVALID_ROUTE_DOC", (_name, doc) => {
      expect(() => routeSchema(doc)).toThrow(expect.objectContaining({ name: "RouteDocError", code: "INVALID_ROUTE_DOC" }));
    });

    it("an unknown auth kind is refused", () => {
      expect(() => routeSchema({ ...base, operationId: "bad4", auth: "anySession" as never })).toThrow(RouteDocError);
    });
  });
});
