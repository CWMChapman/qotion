import type { FastifyPluginAsync } from "fastify";
import { afterAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { buildTestApp } from "../../../../test/harness/app.ts";
import { rateLimitPlugin } from "../../../http/rate-limit.ts";
import { routeSchema } from "../../../http/route-doc.ts";
import { DB_RATE_LIMITS } from "./route-errors.ts";

describe("schema/rate", () => {
  it("DB_RATE_LIMITS carry the agreed numbers", () => {
    expect(DB_RATE_LIMITS.read).toEqual({ bucket: "db-read", max: 300, windowMs: 60_000, keyBy: "user" });
    expect(DB_RATE_LIMITS.write).toEqual({ bucket: "db-write", max: 600, windowMs: 60_000, keyBy: "user" });
    expect(DB_RATE_LIMITS.schema).toEqual({ bucket: "db-schema", max: 30, windowMs: 60_000, keyBy: "user" });
  });

  const apps: Array<Awaited<ReturnType<typeof buildTestApp>>> = [];
  afterAll(async () => {
    await Promise.all(apps.map((a) => a.close()));
  });

  it("returns 429 RATE_LIMITED on the 3rd call when max is 2", async () => {
    const ProbeResponse = z.object({ ok: z.boolean() }).meta({ id: "DbRateProbe" });
    const probePlugin: FastifyPluginAsync = async (app) => {
      app.get(
        "/api/v1/db-rate-probe",
        {
          config: { rateLimit: { ...DB_RATE_LIMITS.schema, max: 2 } },
          schema: routeSchema({
            operationId: "dbRateProbe",
            summary: "DB rate limit probe",
            description: "Probe route used to verify DB_RATE_LIMITS enforcement.",
            tags: ["databases"],
            auth: "public",
            response: { status: 200, schema: ProbeResponse, description: "OK", example: { ok: true } },
            errors: ["RATE_LIMITED"],
          }),
        },
        async () => ({ ok: true }),
      );
    };

    const app = await buildTestApp({
      plugins: [
        { plugin: rateLimitPlugin as never, opts: {} },
        { plugin: probePlugin as never },
      ],
    });
    apps.push(app);

    const r1 = await app.inject({ method: "GET", url: "/api/v1/db-rate-probe" });
    const r2 = await app.inject({ method: "GET", url: "/api/v1/db-rate-probe" });
    const r3 = await app.inject({ method: "GET", url: "/api/v1/db-rate-probe" });

    expect(r1.statusCode).toBe(200);
    expect(r2.statusCode).toBe(200);
    expect(r3.statusCode).toBe(429);
    expect(r3.json()).toMatchObject({ error: { code: "RATE_LIMITED" } });
  });
});
