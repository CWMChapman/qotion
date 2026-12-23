import Fastify, { type FastifyPluginAsync } from "fastify";
import { describe, expect, it } from "vitest";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { buildTestApp } from "../../test/harness/app.ts";
import { buildBase } from "./base.ts";
import { openapiPlugin } from "./openapi.ts";
import { RouteDocError, routeSchema } from "./route-doc.ts";

const Out = z.object({ ok: z.boolean() }).meta({ id: "OpenapiM2Out" });
const Body = z.object({ name: z.string().min(1) }).meta({ id: "OpenapiM2Body" });
const DESC = "Test-only probe used to check the boot guard and the spec.";

type Spec = {
  paths: Record<string, Record<string, unknown>>;
  components: { schemas: Record<string, unknown>; securitySchemes: Record<string, { name?: string }> };
};

/** Boots the bare base with one extra plugin; the boot guard must refuse it. */
async function boot(plugin: FastifyPluginAsync): Promise<void> {
  const app = await buildBase({ logger: false, apiDocs: true });
  await app.register(plugin);
  try {
    await app.ready();
  } finally {
    await app.close();
  }
}

const undocumented: FastifyPluginAsync = async (app) => {
  app.get("/api/test-probe/raw", async () => ({ ok: true }));
};

const undocumentedHealthz: FastifyPluginAsync = async (app) => {
  app.get("/healthz", async () => ({ ok: true }));
};

const hiddenWithoutDocs: FastifyPluginAsync = async (app) => {
  app.get("/api/v1/m2-hidden", { schema: { hide: true } }, async () => ({ ok: true }));
};

const sessionPost: FastifyPluginAsync = async (app) => {
  app.withTypeProvider<ZodTypeProvider>().post(
    "/api/v1/m2-session-post",
    {
      schema: routeSchema({
        operationId: "m2SessionPost",
        summary: "Probe a session POST",
        description: DESC,
        tags: ["me"],
        auth: "session",
        body: Body,
        response: { status: 200, schema: Out, description: "Done", example: { ok: true } },
        errors: ["CONFLICT"],
      }),
    },
    async () => ({ ok: true }),
  );
};

const docsExempt: FastifyPluginAsync = async (app) => {
  app.get("/api/docs/m2-raw", async () => ({ ok: true }));
};

async function specOf(plugins: FastifyPluginAsync[]): Promise<Spec> {
  const app = await buildTestApp({ plugins: plugins.map((plugin) => ({ plugin })) });
  try {
    const res = await app.inject({ method: "GET", url: "/api/v1/openapi.json" });
    expect(res.statusCode).toBe(200);
    return JSON.parse(res.body) as Spec;
  } finally {
    await app.close();
  }
}

describe("openapi boot guard (auth scope)", () => {
  it("refuses an undocumented route under /api", async () => {
    await expect(boot(undocumented)).rejects.toBeInstanceOf(RouteDocError);
  });

  it("refuses an undocumented /healthz", async () => {
    await expect(boot(undocumentedHealthz)).rejects.toBeInstanceOf(RouteDocError);
  });

  it("refuses a hide: true route under /api/v1 that has no docs", async () => {
    await expect(boot(hiddenWithoutDocs)).rejects.toBeInstanceOf(RouteDocError);
  });

  it("exempts routes under /api/docs (Scalar's own pages)", async () => {
    await expect(boot(docsExempt)).resolves.toBeUndefined();
  });
});

describe("openapi spec (auth extensions)", () => {
  it("documents a session POST with security, pin headers and the error statuses", async () => {
    const spec = await specOf([sessionPost]);
    const op = spec.paths["/api/v1/m2-session-post"]?.["post"] as Record<string, unknown> | undefined;
    expect(op?.["security"]).toEqual([{ session: [] }]);
    const parameters = op?.["parameters"] as Array<{ name: string; in: string }> | undefined;
    const headers = (parameters ?? []).filter((p) => p.in === "header").map((p) => p.name);
    expect(headers).toEqual(expect.arrayContaining(["x-tn-account", "x-tn-user"]));
    const responses = op?.["responses"] as Record<string, { content: Record<string, { schema: unknown }> }>;
    for (const status of ["403", "415", "429"]) {
      expect(responses[status]?.content["application/json"]?.schema).toEqual({
        $ref: "#/components/schemas/ApiError",
      });
    }
  });

  it("reflects sessionCookieName in securitySchemes", async () => {
    const app = Fastify({ logger: false });
    await app.register(openapiPlugin, { apiDocs: false, sessionCookieName: "__Host-tn.x" });
    await app.ready();
    try {
      const spec = app.swagger() as unknown as Spec;
      expect(spec.components.securitySchemes["session"]?.name).toBe("__Host-tn.x");
    } finally {
      await app.close();
    }
  });
});
