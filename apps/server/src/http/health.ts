import { Health } from "@tn/core/contracts";
import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError } from "../errors.ts";
import { routeSchema } from "./route-doc.ts";

export interface HealthOptions {
  ready: () => Promise<boolean>;
  /** How long a readiness answer is reused (single in-flight probe); default 1500 ms. */
  readyCacheMs?: number;
}

const DEFAULT_READY_CACHE_MS = 1_500;

/** One probe at a time; a failing probe (DB down) means "not ready", never an error response. */
function cachedReadiness(ready: () => Promise<boolean>, ttlMs: number): () => Promise<boolean> {
  let inFlight: Promise<boolean> | undefined;
  let settledAt = -Infinity;
  return () => {
    if (inFlight !== undefined && (settledAt === -Infinity || performance.now() - settledAt < ttlMs)) {
      return inFlight;
    }
    settledAt = -Infinity;
    const probe = ready()
      .catch(() => false)
      .finally(() => {
        settledAt = performance.now();
      });
    inFlight = probe;
    return probe;
  };
}

/** Liveness (`/healthz`) and readiness (`/readyz`) endpoints. */
export const healthPlugin: FastifyPluginAsync<HealthOptions> = async (app, opts) => {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const isReady = cachedReadiness(opts.ready, opts.readyCacheMs ?? DEFAULT_READY_CACHE_MS);

  typed.get(
    "/healthz",
    {
      schema: routeSchema({
        operationId: "getHealthz",
        summary: "Liveness check",
        description: "Returns ok: true when the HTTP server process is alive and handling requests.",
        tags: ["ops"],
        auth: "public",
        response: {
          status: 200,
          schema: Health,
          description: "Server is alive",
          example: { ok: true },
        },
        errors: [],
      }),
    },
    async () => ({ ok: true as const }),
  );

  typed.get(
    "/readyz",
    {
      schema: routeSchema({
        operationId: "getReadyz",
        summary: "Readiness check",
        description: "Checks database connectivity and migration currency; returns 503 NOT_READY when not ready.",
        tags: ["ops"],
        auth: "public",
        response: {
          status: 200,
          schema: Health,
          description: "Server is ready",
          example: { ok: true },
        },
        errors: ["NOT_READY"],
      }),
    },
    async () => {
      if (!(await isReady())) throw new AppError("NOT_READY");
      return { ok: true as const };
    },
  );
};
