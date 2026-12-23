import { Writable } from "node:stream";
import { ApiError, UserId } from "@tn/core/contracts";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { buildTestApp } from "../../test/harness/app.ts";
import { createFakeAuth } from "../../test/harness/fake-auth.ts";
import { buildBase } from "./base.ts";
import { ctxPlugin } from "./ctx.ts";
import { errorsPlugin } from "./errors.ts";
import { healthPlugin } from "./health.ts";
import {
  bucketFor,
  clientKey,
  DEFAULT_BUCKETS,
  DEFAULT_IP_LIMIT,
  FILES_READ_LIMIT,
  rateLimitPlugin,
  REALTIME_LIMIT,
  SEARCH_LIMIT,
  UPLOAD_SESSION_LIMIT,
  UPLOAD_USER_LIMIT,
} from "./rate-limit.ts";
import { routeSchema } from "./route-doc.ts";

const USER_A = UserId.parse("01900000-0000-7000-8000-000000000011");
const USER_B = UserId.parse("01900000-0000-7000-8000-000000000012");

const OkSchema = z.object({ ok: z.boolean() }).meta({ id: "RateProbeOk", description: "OK" });

describe("named route buckets (pages and files)", () => {
  it.each([
    ["upload on session routes", UPLOAD_USER_LIMIT, { bucket: "upload", max: 60, windowMs: 60_000, keyBy: "user" }],
    ["upload on the raw PUT", UPLOAD_SESSION_LIMIT, { bucket: "upload", max: 60, windowMs: 60_000, keyBy: "session" }],
    ["search", SEARCH_LIMIT, { bucket: "search", max: 120, windowMs: 60_000, keyBy: "user" }],
    ["file reads", FILES_READ_LIMIT, { bucket: "files-read", max: 600, windowMs: 60_000, keyBy: "session" }],
    ["realtime upgrades", REALTIME_LIMIT, { bucket: "realtime", max: 30, windowMs: 60_000, keyBy: "ip" }],
  ])("%s", (_name, actual, expected) => {
    expect(actual).toEqual(expected);
  });
});

describe("bucketFor", () => {
  it.each([
    ["/api/auth/callback/google", "auth"],
    ["/api/auth/callback/google?code=123", "auth"],
    ["/api/v1/accounts/google", "auth"],
    ["/api/test/sign-in", "auth"],
    ["/api/v1/workspaces", "default"],
    ["/api/v1/me", "default"],
    ["/api/v1/accounts/%67oogle", "auth"],
    ["/api/test/sign-%69n", "auth"],
    ["/%61pi/auth/callback/google", "auth"],
  ])("bucketFor(%s) → %s", (url, expected) => {
    expect(bucketFor(url)).toBe(expected);
  });
});

describe("rateLimitPlugin defaults", () => {
  it("stage A default ceiling (1200) is above the default bucket (600)", () => {
    expect(DEFAULT_IP_LIMIT.max).toBe(1200);
    expect(DEFAULT_BUCKETS["default"]?.max).toBe(600);
    expect(DEFAULT_IP_LIMIT.max).toBeGreaterThan(DEFAULT_BUCKETS["default"]!.max);
  });
});

describe("rateLimitPlugin integration", () => {
  it("stage A ip.max: 5 counts requests with invalid X-TN-User → 6th is 429 RATE_LIMITED + Retry-After", async () => {
    const auth = createFakeAuth();
    const app = await buildTestApp({
      plugins: [
        {
          plugin: async (a) => {
            await a.register(rateLimitPlugin, { ip: { max: 5, windowMs: 60_000 } });
            await a.register(ctxPlugin, { auth, newId: () => "m-1" });
            a.get(
              "/api/v1/__probe/rl/stage-a",
              {
                schema: routeSchema({
                  operationId: "probeRlStageA",
                  summary: "Probe stage A rate limit",
                  description: "Test-only session route for verifying stage A IP rate limiting.",
                  tags: ["meta"],
                  auth: "session",
                  response: { status: 200, schema: OkSchema, description: "OK", example: { ok: true } },
                  errors: [],
                }),
              },
              async () => ({ ok: true }),
            );
          },
        },
      ],
    });
    try {
      for (let i = 0; i < 5; i += 1) {
        const res = await app.inject({
          method: "GET",
          url: "/api/v1/__probe/rl/stage-a",
          headers: { "x-tn-account": "0", "x-tn-user": "not-a-uuid" },
        });
        expect(res.statusCode).toBe(400);
      }
      const sixth = await app.inject({
        method: "GET",
        url: "/api/v1/__probe/rl/stage-a",
        headers: { "x-tn-account": "0", "x-tn-user": "not-a-uuid" },
      });
      expect(sixth.statusCode).toBe(429);
      expect(ApiError.parse(sixth.json()).error.code).toBe("RATE_LIMITED");
      expect(Number(sixth.headers["retry-after"])).toBeGreaterThan(0);
    } finally {
      await app.close();
    }
  });

  it("auth bucket max: 3 → 4th POST to an auth probe from one IP → 429", async () => {
    const app = await buildTestApp({
      plugins: [
        {
          plugin: async (a) => {
            await a.register(rateLimitPlugin, {
              buckets: { auth: { max: 3, windowMs: 60_000, keyBy: "ip" } },
            });
            a.post(
              "/api/v1/accounts/google",
              {
                schema: routeSchema({
                  operationId: "probeRlAuthBucket",
                  summary: "Probe auth bucket",
                  description: "Test-only auth route for verifying the stage B auth rate limit bucket.",
                  tags: ["accounts"],
                  auth: "public",
                  response: { status: 200, schema: OkSchema, description: "OK", example: { ok: true } },
                  errors: [],
                }),
              },
              async () => ({ ok: true }),
            );
          },
        },
      ],
    });
    try {
      for (let i = 0; i < 3; i += 1) {
        const res = await app.inject({ method: "POST", url: "/api/v1/accounts/google" });
        expect(res.statusCode).toBe(200);
      }
      const fourth = await app.inject({ method: "POST", url: "/api/v1/accounts/google" });
      expect(fourth.statusCode).toBe(429);
      expect(ApiError.parse(fourth.json()).error.code).toBe("RATE_LIMITED");
    } finally {
      await app.close();
    }
  });

  it.each([
    { max: 3, expected: [200, 200, 200, 429] },
    { max: 1000, expected: Array.from({ length: 25 }, () => 200) },
  ])("a route's own auth config yields to the configured auth bucket (max $max)", async ({ max, expected }) => {
    const app = await buildTestApp({
      plugins: [
        {
          plugin: async (a) => {
            await a.register(rateLimitPlugin, { buckets: { auth: { max, windowMs: 60_000, keyBy: "ip" } } });
            a.post(
              "/api/v1/accounts/google",
              {
                config: { rateLimit: { bucket: "auth", max: 20, windowMs: 60_000, keyBy: "ip" } },
                schema: routeSchema({
                  operationId: `probeRlRouteConfig${max}`,
                  summary: "Probe route config",
                  description: "Test-only auth route that states its own limit, like identityRoutes does.",
                  tags: ["accounts"],
                  auth: "public",
                  response: { status: 200, schema: OkSchema, description: "OK", example: { ok: true } },
                  errors: [],
                }),
              },
              async () => ({ ok: true }),
            );
          },
        },
      ],
    });
    try {
      const statuses: number[] = [];
      for (let i = 0; i < expected.length; i += 1) {
        statuses.push((await app.inject({ method: "POST", url: "/api/v1/accounts/google" })).statusCode);
      }
      expect(statuses).toEqual(expected);
    } finally {
      await app.close();
    }
  });

  it("default bucket keyed by user: two users on one IP have separate counters", async () => {
    const auth = createFakeAuth();
    auth.addDevice("dev-a", [{ id: USER_A, email: "a@example.com", name: "A", image: null }]);
    auth.addDevice("dev-b", [{ id: USER_B, email: "b@example.com", name: "B", image: null }]);

    const app = await buildTestApp({
      plugins: [
        {
          plugin: async (a) => {
            await a.register(rateLimitPlugin, {
              buckets: { default: { max: 2, windowMs: 60_000, keyBy: "user" } },
            });
            await a.register(ctxPlugin, { auth, newId: () => "m-1" });
            a.get(
              "/api/v1/__probe/rl/user",
              {
                schema: routeSchema({
                  operationId: "probeRlUserBucket",
                  summary: "Probe user bucket",
                  description: "Test-only session route for verifying per-user rate limiting.",
                  tags: ["meta"],
                  auth: "session",
                  response: { status: 200, schema: OkSchema, description: "OK", example: { ok: true } },
                  errors: [],
                }),
              },
              async () => ({ ok: true }),
            );
          },
        },
      ],
    });
    try {
      const headersA = { cookie: "tn-fake=dev-a", "x-tn-account": "0", "x-tn-user": USER_A };
      const headersB = { cookie: "tn-fake=dev-b", "x-tn-account": "0", "x-tn-user": USER_B };

      expect((await app.inject({ method: "GET", url: "/api/v1/__probe/rl/user", headers: headersA })).statusCode).toBe(200);
      expect((await app.inject({ method: "GET", url: "/api/v1/__probe/rl/user", headers: headersA })).statusCode).toBe(200);
      expect((await app.inject({ method: "GET", url: "/api/v1/__probe/rl/user", headers: headersA })).statusCode).toBe(429);

      expect((await app.inject({ method: "GET", url: "/api/v1/__probe/rl/user", headers: headersB })).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it("keyBy: workspace charges the caller, not the caller-chosen workspaceId", async () => {
    const auth = createFakeAuth();
    auth.addDevice("dev-a", [{ id: USER_A, email: "a@example.com", name: "A", image: null }]);
    auth.addDevice("dev-b", [{ id: USER_B, email: "b@example.com", name: "B", image: null }]);
    const app = await buildTestApp({
      plugins: [
        {
          plugin: async (a) => {
            await a.register(rateLimitPlugin, {});
            await a.register(ctxPlugin, { auth, newId: () => "m-1" });
            a.get(
              "/api/v1/__probe/rl/ws/:workspaceId",
              {
                config: { rateLimit: { bucket: "probe", max: 2, windowMs: 60_000, keyBy: "workspace" } },
                schema: routeSchema({
                  operationId: "probeRlWorkspace",
                  summary: "Probe workspace bucket",
                  description: "Test-only route for verifying workspace-keyed rate limiting.",
                  tags: ["meta"],
                  auth: "session",
                  params: z.object({ workspaceId: z.string() }),
                  response: { status: 200, schema: OkSchema, description: "OK", example: { ok: true } },
                  errors: [],
                }),
              },
              async () => ({ ok: true }),
            );
          },
        },
      ],
    });
    try {
      const headersA = { cookie: "tn-fake=dev-a", "x-tn-account": "0", "x-tn-user": USER_A };
      const headersB = { cookie: "tn-fake=dev-b", "x-tn-account": "0", "x-tn-user": USER_B };
      const hit = (headers: Record<string, string>, ws: string) =>
        app.inject({ method: "GET", url: `/api/v1/__probe/rl/ws/${ws}`, headers });
      // Rotating workspace ids does not give user A a fresh counter.
      expect((await hit(headersA, "ws-1")).statusCode).toBe(200);
      expect((await hit(headersA, "ws-2")).statusCode).toBe(200);
      expect((await hit(headersA, "ws-3")).statusCode).toBe(429);
      // Another user (or a non-member) draining "ws-1" cannot spend user B's budget.
      expect((await hit(headersB, "ws-1")).statusCode).toBe(200);
      expect((await hit(headersB, "ws-1")).statusCode).toBe(200);
      expect((await hit(headersB, "ws-1")).statusCode).toBe(429);
    } finally {
      await app.close();
    }
  });

  it("stage A ip.max: 2 → the 3rd request to /%61pi/<probe> is 429", async () => {
    const app = await buildTestApp({
      plugins: [
        {
          plugin: async (a) => {
            await a.register(rateLimitPlugin, { ip: { max: 2, windowMs: 60_000 } });
            a.get(
              "/api/v1/__probe/rl/enc",
              {
                schema: routeSchema({
                  operationId: "probeRlEncoded",
                  summary: "Probe percent-encoded path",
                  description: "Test-only route for verifying stage A sees percent-encoded /api paths.",
                  tags: ["meta"],
                  auth: "public",
                  response: { status: 200, schema: OkSchema, description: "OK", example: { ok: true } },
                  errors: [],
                }),
              },
              async () => ({ ok: true }),
            );
          },
        },
      ],
    });
    try {
      const codes: number[] = [];
      for (let i = 0; i < 3; i += 1) {
        codes.push((await app.inject({ method: "GET", url: "/%61pi/v1/__probe/rl/enc" })).statusCode);
      }
      expect(codes).toEqual([200, 200, 429]);
    } finally {
      await app.close();
    }
  });

  it("/readyz counts against stage A", async () => {
    const app = await buildTestApp({
      plugins: [
        {
          plugin: async (a) => {
            await a.register(rateLimitPlugin, { ip: { max: 2, windowMs: 60_000 } });
            await a.register(healthPlugin, { ready: async () => true });
          },
        },
      ],
    });
    try {
      const codes: number[] = [];
      for (let i = 0; i < 3; i += 1) codes.push((await app.inject({ method: "GET", url: "/readyz" })).statusCode);
      expect(codes).toEqual([200, 200, 429]);
    } finally {
      await app.close();
    }
  });

  it("an auth route reached through an encoded path still uses the auth bucket", async () => {
    const app = await buildTestApp({
      plugins: [
        {
          plugin: async (a) => {
            await a.register(rateLimitPlugin, { buckets: { auth: { max: 1, windowMs: 60_000, keyBy: "ip" } } });
            a.post(
              "/api/v1/accounts/google",
              {
                schema: routeSchema({
                  operationId: "probeRlAuthEncoded",
                  summary: "Probe auth bucket via encoded path",
                  description: "Test-only auth route reached through percent-encoded paths.",
                  tags: ["accounts"],
                  auth: "public",
                  response: { status: 200, schema: OkSchema, description: "OK", example: { ok: true } },
                  errors: [],
                }),
              },
              async () => ({ ok: true }),
            );
          },
        },
      ],
    });
    try {
      const post = (url: string) =>
        app.inject({ method: "POST", url, headers: { "content-type": "application/json" }, payload: {} });
      expect((await post("/api/v1/accounts/%67oogle")).statusCode).toBe(200);
      expect((await post("/%61pi/v1/accounts/google")).statusCode).toBe(429);
    } finally {
      await app.close();
    }
  });

  it("clientKey groups an IPv6 /64 and leaves IPv4 alone", () => {
    expect(clientKey("203.0.113.9")).toBe("203.0.113.9");
    expect(clientKey("2001:db8:1:2:aaaa::1")).toBe(clientKey("2001:db8:1:2:bbbb:cccc:dddd:eeee"));
    expect(clientKey("2001:db8:1:2::1")).not.toBe(clientKey("2001:db8:1:3::1"));
    expect(clientKey("::1")).toBe("0:0:0:0::/64");
  });

  it("trustProxy: ['127.0.0.1'] separates stage-A counters by X-Forwarded-For", async () => {
    const app = await buildBase({ logger: false, apiDocs: false, trustProxy: ["127.0.0.1"] });
    await app.register(rateLimitPlugin, { ip: { max: 2, windowMs: 60_000 } });
    app.get(
      "/api/v1/__probe/rl/xff",
      {
        schema: routeSchema({
          operationId: "probeRlXff",
          summary: "Probe XFF trustProxy",
          description: "Test-only route for verifying trustProxy X-Forwarded-For stage A counters.",
          tags: ["meta"],
          auth: "public",
          response: { status: 200, schema: OkSchema, description: "OK", example: { ok: true } },
          errors: [],
        }),
      },
      async () => ({ ok: true }),
    );
    await app.ready();
    try {
      for (let i = 0; i < 2; i += 1) {
        const res = await app.inject({
          method: "GET",
          url: "/api/v1/__probe/rl/xff",
          remoteAddress: "127.0.0.1",
          headers: { "x-forwarded-for": "203.0.113.1" },
        });
        expect(res.statusCode).toBe(200);
      }
      const blockedFirst = await app.inject({
        method: "GET",
        url: "/api/v1/__probe/rl/xff",
        remoteAddress: "127.0.0.1",
        headers: { "x-forwarded-for": "203.0.113.1" },
      });
      expect(blockedFirst.statusCode).toBe(429);

      const secondXff = await app.inject({
        method: "GET",
        url: "/api/v1/__probe/rl/xff",
        remoteAddress: "127.0.0.1",
        headers: { "x-forwarded-for": "203.0.113.2" },
      });
      expect(secondXff.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it("untrusted remoteAddress with varying XFF shares one counter and logs one warn per minute", async () => {
    const logs: Array<{ level: number; msg?: string }> = [];
    const stream = new Writable({
      write(chunk, _enc, cb) {
        for (const line of String(chunk).trim().split("\n")) {
          if (line.length > 0) logs.push(JSON.parse(line) as { level: number; msg?: string });
        }
        cb();
      },
    });
    let nowMs = 1_000_000;
    const app = Fastify({ trustProxy: ["127.0.0.1"], logger: { level: "warn", stream } });
    await app.register(errorsPlugin);
    await app.register(rateLimitPlugin, {
      ip: { max: 2, windowMs: 60_000 },
      clock: { now: () => new Date(nowMs) },
    });
    app.get("/api/v1/__probe/rl/untrusted", { schema: { hide: true } }, async () => ({ ok: true }));
    await app.ready();
    try {
      const r1 = await app.inject({
        method: "GET",
        url: "/api/v1/__probe/rl/untrusted",
        remoteAddress: "10.0.0.9",
        headers: { "x-forwarded-for": "203.0.113.1" },
      });
      const r2 = await app.inject({
        method: "GET",
        url: "/api/v1/__probe/rl/untrusted",
        remoteAddress: "10.0.0.9",
        headers: { "x-forwarded-for": "203.0.113.2" },
      });
      const r3 = await app.inject({
        method: "GET",
        url: "/api/v1/__probe/rl/untrusted",
        remoteAddress: "10.0.0.9",
        headers: { "x-forwarded-for": "203.0.113.3" },
      });
      expect(r1.statusCode).toBe(200);
      expect(r2.statusCode).toBe(200);
      expect(r3.statusCode).toBe(429);

      const warns = logs.filter((l) => l.level === 40 && l.msg?.includes("X-Forwarded-For"));
      expect(warns).toHaveLength(1);

      nowMs += 60_000;
      await app.inject({
        method: "GET",
        url: "/api/v1/__probe/rl/untrusted",
        remoteAddress: "10.0.0.9",
        headers: { "x-forwarded-for": "203.0.113.4" },
      });
      const warnsAfterMinute = logs.filter((l) => l.level === 40 && l.msg?.includes("X-Forwarded-For"));
      expect(warnsAfterMinute).toHaveLength(2);
    } finally {
      await app.close();
    }
  });
});
