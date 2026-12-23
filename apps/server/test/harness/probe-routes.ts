import { PageId } from "@tn/core/contracts";
import type { FastifyPluginAsync } from "fastify";
import fp from "fastify-plugin";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { routeSchema } from "../../src/http/route-doc.ts";

export const ProbeItem = z
  .object({ id: PageId, name: z.string(), verbose: z.boolean().optional() })
  .meta({ id: "ProbeItem", description: "A test-only item" });

export const ProbeItemInput = z.object({ name: z.string().min(1).max(100) }).meta({
  id: "ProbeItemBody",
  description: "Body for creating a test-only item",
});

const EXAMPLE_ID = "00000000-0000-4000-8000-000000000001";

/** Test-only documented routes (never registered by app.ts). Handlers return fixed data; no DB. */
export const probeRoutes: FastifyPluginAsync = fp(
  async (app) => {
    const typed = app.withTypeProvider<ZodTypeProvider>();
    typed.get(
      "/api/v1/__probe/items/:id",
      {
        schema: routeSchema({
          operationId: "getProbeItem",
          summary: "Get a probe item",
          description: "Test-only route that returns a fixed item for any valid id.",
          tags: ["meta"],
          auth: "session",
          params: z.object({ id: PageId }),
          querystring: z.object({ verbose: z.coerce.boolean().optional() }),
          response: {
            status: 200,
            schema: ProbeItem,
            description: "The probe item",
            example: { id: EXAMPLE_ID, name: "Probe item" },
          },
          errors: ["NOT_FOUND"],
        }),
      },
      async (req) => ({ id: req.params.id, name: "Probe item" }),
    );
    typed.post(
      "/api/v1/__probe/items",
      {
        schema: routeSchema({
          operationId: "createProbeItem",
          summary: "Create a probe item",
          description: "Test-only route that echoes a fixed item; nothing is stored.",
          tags: ["meta"],
          auth: "session_or_token",
          body: ProbeItemInput,
          response: {
            status: 201,
            schema: ProbeItem,
            description: "The created probe item",
            example: { id: EXAMPLE_ID, name: "Probe item" },
          },
          errors: ["CONFLICT"],
        }),
      },
      async (req, reply) => reply.code(201).send({ id: EXAMPLE_ID, name: req.body.name }),
    );
    typed.delete(
      "/api/v1/__probe/items/:id",
      {
        schema: routeSchema({
          operationId: "deleteProbeItem",
          summary: "Delete a probe item",
          description: "Test-only route that deletes nothing and answers 204 with no body.",
          tags: ["meta"],
          auth: "session",
          params: z.object({ id: PageId }),
          response: { status: 204, description: "Deleted" },
          errors: ["NOT_FOUND"],
        }),
      },
      async (_req, reply) => reply.code(204).send(),
    );
  },
  { name: "tn-probe-routes" },
);
