import { ApiError, UserId } from "@tn/core/contracts";
import Fastify, { type FastifyInstance, type FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { buildTestApp } from "../../test/harness/app.ts";
import { createFakeAuth } from "../../test/harness/fake-auth.ts";
import { createIdGenerator } from "../ids.ts";
import { DEVICE_WRITE_OPERATIONS, ctxPlugin } from "./ctx.ts";
import { errorsPlugin } from "./errors.ts";
import { rateLimitPlugin } from "./rate-limit.ts";
import { requireAnySessionCtx } from "./request-ctx.ts";
import { oauthRoutes } from "./oauth-routes.ts";
import { documentedOperations, routeSchema, type RouteAuth } from "./route-doc.ts";
import { securityPlugin } from "./security.ts";

const USER_A: UserId = UserId.parse("01900000-0000-7000-8000-000000000001");
const USER_B: UserId = UserId.parse("01900000-0000-7000-8000-000000000002");
const FIXED_NOW = new Date("2026-06-01T12:00:00.000Z");

const ProbeCtxResponse = z
  .object({
    actorKind: z.string(),
    userId: z.string().nullable(),
    accountIndex: z.number().nullable(),
    sessionId: z.string().nullable(),
    requestId: z.string(),
    clientMutationId: z.string(),
    now: z.string(),
  })
  .meta({ id: "ProbeCtxResponse", description: "Probe response echoing req.actorCtx" });

const ProbePublicResponse = z
  .object({ hasActor: z.boolean() })
  .meta({ id: "ProbePublicResponse", description: "Probe response for device/public routes" });

function makeProbeHandler() {
  return async (req: { actorCtx?: { actor: { kind: string; userId?: string }; accountIndex: number | null; sessionId: string | null; requestId: string; clientMutationId: string; now: Date } }) => {
    const ctx = req.actorCtx!;
    return {
      actorKind: ctx.actor.kind,
      userId: ctx.actor.kind === "system" ? null : (ctx.actor.userId ?? null),
      accountIndex: ctx.accountIndex,
      sessionId: ctx.sessionId,
      requestId: ctx.requestId,
      clientMutationId: ctx.clientMutationId,
      now: ctx.now.toISOString(),
    };
  };
}

describe("ctxPlugin", () => {
  let app: FastifyInstance;
  const auth = createFakeAuth();
  let seq = 0;
  const newId = () => {
    seq += 1;
    return `generated-mut-${seq}`;
  };

  beforeAll(async () => {
    auth.addDevice("dev-1", [
      { id: USER_A, email: "a@example.com", name: "User A", image: null },
    ]);

    app = await buildTestApp({
      plugins: [
        {
          plugin: async (a) => {
            await a.register(ctxPlugin, { auth, newId, clock: { now: () => FIXED_NOW } });
            a.get(
              "/api/v1/__probe/ctx/session",
              {
                schema: routeSchema({
                  operationId: "probeCtxSession",
                  summary: "Probe session route",
                  description: "Test-only session route that echoes the resolved actor context.",
                  tags: ["meta"],
                  auth: "session",
                  response: {
                    status: 200,
                    schema: ProbeCtxResponse,
                    description: "Resolved actor context",
                    example: {
                      actorKind: "user",
                      userId: USER_A,
                      accountIndex: 0,
                      sessionId: "s1",
                      requestId: "r1",
                      clientMutationId: "m1",
                      now: FIXED_NOW.toISOString(),
                    },
                  },
                  errors: [],
                }),
              },
              makeProbeHandler(),
            );
            a.get(
              "/api/v1/__probe/ctx/device",
              {
                schema: routeSchema({
                  operationId: "probeCtxDevice",
                  summary: "Probe device route",
                  description: "Test-only device-auth route that does not require account pin headers.",
                  tags: ["meta"],
                  auth: "device",
                  response: {
                    status: 200,
                    schema: ProbePublicResponse,
                    description: "Whether actorCtx was set",
                    example: { hasActor: false },
                  },
                  errors: [],
                }),
              },
              async (req) => ({ hasActor: req.actorCtx !== undefined }),
            );
            a.get(
              "/api/v1/__probe/ctx/public",
              {
                schema: routeSchema({
                  operationId: "probeCtxPublic",
                  summary: "Probe public route",
                  description: "Test-only public route that does not require account pin headers.",
                  tags: ["meta"],
                  auth: "public",
                  response: {
                    status: 200,
                    schema: ProbePublicResponse,
                    description: "Whether actorCtx was set",
                    example: { hasActor: false },
                  },
                  errors: [],
                }),
              },
              async (req) => ({ hasActor: req.actorCtx !== undefined }),
            );
          },
        },
      ],
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it("no headers on session route → 400 ACCOUNT_REQUIRED", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/__probe/ctx/session" });
    expect(res.statusCode).toBe(400);
    expect(ApiError.parse(res.json()).error.code).toBe("ACCOUNT_REQUIRED");
  });

  it("X-TN-Account: 9 → 400 ACCOUNT_REQUIRED", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/__probe/ctx/session",
      headers: { cookie: "tn-fake=dev-1", "x-tn-account": "9", "x-tn-user": USER_A },
    });
    expect(res.statusCode).toBe(400);
    expect(ApiError.parse(res.json()).error.code).toBe("ACCOUNT_REQUIRED");
  });

  it("index 1 with one device → 401 ACCOUNT_NOT_SIGNED_IN", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/__probe/ctx/session",
      headers: { cookie: "tn-fake=dev-1", "x-tn-account": "1", "x-tn-user": USER_A },
    });
    expect(res.statusCode).toBe(401);
    expect(ApiError.parse(res.json()).error.code).toBe("ACCOUNT_NOT_SIGNED_IN");
  });

  it("index 0 with another user → 409 ACCOUNT_MISMATCH", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/__probe/ctx/session",
      headers: { cookie: "tn-fake=dev-1", "x-tn-account": "0", "x-tn-user": USER_B },
    });
    expect(res.statusCode).toBe(409);
    expect(ApiError.parse(res.json()).error.code).toBe("ACCOUNT_MISMATCH");
  });

  it("valid pin → 200 with actor.kind === 'user' and mutation/request ids", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/__probe/ctx/session",
      headers: {
        cookie: "tn-fake=dev-1",
        "x-tn-account": "0",
        "x-tn-user": USER_A,
        "x-tn-mutation-id": "client_mut-01",
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      actorKind: "user",
      userId: USER_A,
      accountIndex: 0,
      clientMutationId: "client_mut-01",
      now: FIXED_NOW.toISOString(),
    });
  });

  it("invalid X-TN-Mutation-Id falls back to newId()", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/__probe/ctx/session",
      headers: {
        cookie: "tn-fake=dev-1",
        "x-tn-account": "0",
        "x-tn-user": USER_A,
        "x-tn-mutation-id": "bad value with spaces!",
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().clientMutationId).toMatch(/^generated-mut-/);
  });

  it("device and public probes → 200 without headers", async () => {
    const devRes = await app.inject({ method: "GET", url: "/api/v1/__probe/ctx/device" });
    expect(devRes.statusCode).toBe(200);
    expect(devRes.json()).toEqual({ hasActor: false });

    const pubRes = await app.inject({ method: "GET", url: "/api/v1/__probe/ctx/public" });
    expect(pubRes.statusCode).toBe(200);
    expect(pubRes.json()).toEqual({ hasActor: false });
  });

  it("no header combination yields actor.kind === 'system'", async () => {
    const attempts = [
      { "x-tn-account": "0", "x-tn-user": "system" },
      { "x-tn-account": "0", "x-tn-user": USER_A, "x-tn-actor": "system", cookie: "tn-fake=dev-1" },
    ];
    for (const headers of attempts) {
      const res = await app.inject({ method: "GET", url: "/api/v1/__probe/ctx/session", headers });
      if (res.statusCode === 200) {
        expect(res.json().actorKind).toBe("user");
      } else {
        expect(res.statusCode).toBe(400);
      }
    }
  });

  it("undocumented /api/v1/ probe with schema.hide: true → 400 ACCOUNT_REQUIRED without pin headers", async () => {
    const bare = Fastify({ logger: false });
    await bare.register(errorsPlugin);
    await bare.register(ctxPlugin, { auth, newId: createIdGenerator(), clock: { now: () => FIXED_NOW } });
    bare.get("/api/v1/__probe/undoc", { schema: { hide: true } }, async () => ({ ok: true }));
    await bare.ready();
    try {
      const res = await bare.inject({ method: "GET", url: "/api/v1/__probe/undoc" });
      expect(res.statusCode).toBe(400);
      expect(ApiError.parse(res.json()).error.code).toBe("ACCOUNT_REQUIRED");
    } finally {
      await bare.close();
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Documented-auth rules (auth documentation): device / signedUpload routes, boot guards, per-route exemptions.
// ---------------------------------------------------------------------------------------------

const ORIGIN = "http://localhost:4324";
const APP_HEADERS = { origin: ORIGIN };
const Ok = z.object({ ok: z.boolean() });
const SessionsEcho = z
  .object({ users: z.array(z.object({ userId: z.string(), sessionId: z.string() })), requestId: z.string() })
  .meta({ id: "ProbeSessionsEcho", description: "Probe response echoing req.anySessionCtx" });
const MutationEcho = z.object({ clientMutationId: z.string() }).meta({ id: "ProbeMutationEcho", description: "Probe echo" });

type Probe = (app: FastifyInstance) => void;

/** security → ctx (the app.ts order), then the probe routes, inside one test plugin. */
function stack(auth: ReturnType<typeof createFakeAuth>, probe: Probe, extra?: FastifyPluginAsync): FastifyPluginAsync {
  return async (a) => {
    await a.register(securityPlugin, { appOrigin: ORIGIN, webMode: "off", nodeEnv: "test", scriptHashes: [], hmr: null });
    // Called, not registered: the hooks it adds must reach the probe routes of this same scope.
    if (extra !== undefined) await extra(a, {});
    await a.register(ctxPlugin, { auth, newId: createIdGenerator(), clock: { now: () => FIXED_NOW } });
    probe(a);
  };
}

function ok(operationId: string, kind: `${RouteAuth} ${"GET" | "POST" | "PUT" | "DELETE"}`, extra: object = {}) {
  const [authKind, method] = kind.split(" ") as [RouteAuth, "GET" | "POST" | "PUT" | "DELETE"];
  return routeSchema({
    operationId,
    summary: `Probe ${operationId}`,
    description: `Test-only ${authKind} ${method} route used by the ctx plugin tests.`,
    tags: ["meta"],
    auth: authKind,
    method,
    response: { status: 200, schema: Ok, description: "ok", example: { ok: true } },
    errors: [],
    ...extra,
  });
}

describe("ctxPlugin documented-auth rules", () => {
  const auth = createFakeAuth();
  beforeAll(() => {
    auth.addDevice("dev-1", [
      { id: USER_A, email: "a@example.com", name: "User A", image: null },
      { id: USER_B, email: "b@example.com", name: "User B", image: null },
    ]);
    auth.addDevice("dev-2", [{ id: USER_B, email: "b@example.com", name: "User B", image: null }]);
  });
  const build = (probe: Probe, extra?: FastifyPluginAsync) => buildTestApp({ plugins: [{ plugin: stack(auth, probe, extra) }] });

  it("device GET without pin headers: the handler sees every device user; the same path as `session` is 400 ACCOUNT_REQUIRED", async () => {
    const echo = async (req: Parameters<typeof requireAnySessionCtx>[0] & { id: string }) => {
      const ctx = requireAnySessionCtx(req);
      return { users: ctx.users, requestId: ctx.requestId };
    };
    const device = await build((a) =>
      a.withTypeProvider<ZodTypeProvider>().get(
        "/api/v1/__probe/pages-files/accounts",
        { schema: ok("m3DeviceGet", "device GET", { response: { status: 200, schema: SessionsEcho, description: "ok", example: { users: [], requestId: "r" } } }) },
        echo,
      ),
    );
    const session = await build((a) =>
      a.withTypeProvider<ZodTypeProvider>().get("/api/v1/__probe/pages-files/accounts", { schema: ok("m3SessionGet", "session GET") }, async () => ({ ok: true })),
    );
    try {
      const res = await device.inject({ method: "GET", url: "/api/v1/__probe/pages-files/accounts", headers: { cookie: "tn-fake=dev-1" } });
      expect(res.statusCode).toBe(200);
      expect(res.json().users.map((u: { userId: string }) => u.userId)).toEqual([USER_A, USER_B]);
      expect(new Set(res.json().users.map((u: { sessionId: string }) => u.sessionId)).size).toBe(2);
      const none = await device.inject({ method: "GET", url: "/api/v1/__probe/pages-files/accounts" });
      expect(none.json().users).toEqual([]);
      const pinned = await session.inject({ method: "GET", url: "/api/v1/__probe/pages-files/accounts", headers: { cookie: "tn-fake=dev-1" } });
      expect(pinned.statusCode).toBe(400);
      expect(ApiError.parse(pinned.json()).error.code).toBe("ACCOUNT_REQUIRED");
    } finally {
      await device.close();
      await session.close();
    }
  });

  it("device on a write route is a boot error unless its operationId is in DEVICE_WRITE_OPERATIONS", async () => {
    await expect(
      build((a) => a.withTypeProvider<ZodTypeProvider>().post("/api/v1/__probe/pages-files/dev-post", { schema: ok("m3DevicePost", "device POST") }, async () => ({ ok: true }))),
    ).rejects.toMatchObject({ code: "INVALID_ROUTE_DOC", message: expect.stringContaining("DEVICE_WRITE_OPERATIONS") });
    expect([...DEVICE_WRITE_OPERATIONS]).toContain("startGoogleSignIn");
  });

  it("signedUpload PUT with an octet-stream body and no pin headers reaches the handler", async () => {
    const app = await build(
      (a) =>
        a.withTypeProvider<ZodTypeProvider>().put(
          "/api/v1/__probe/pages-files/upload",
          {
            config: { allowContentTypes: ["application/octet-stream"] },
            schema: ok("m3PutUpload", "signedUpload PUT", {
              rawBody: { contentType: "application/octet-stream", description: "bytes" },
            }),
          },
          async (req) => ({ ok: Buffer.isBuffer(req.body) && req.body.length === 3 && requireAnySessionCtx(req).users.length === 2 }),
        ),
      async (a) => {
        a.addContentTypeParser("application/octet-stream", { parseAs: "buffer" }, (_req, body, done) => done(null, body));
      },
    );
    try {
      const res = await app.inject({
        method: "PUT",
        url: "/api/v1/__probe/pages-files/upload",
        headers: { ...APP_HEADERS, "content-type": "application/octet-stream", cookie: "tn-fake=dev-1" },
        payload: Buffer.from([1, 2, 3]),
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ ok: true });
    } finally {
      await app.close();
    }
  });

  it("signedUpload registered on a POST route is a boot error", async () => {
    await expect(
      build((a) =>
        a.withTypeProvider<ZodTypeProvider>().post(
          "/api/v1/__probe/pages-files/upload-post",
          { schema: ok("m3UploadPost", "signedUpload PUT") },
          async () => ({ ok: true }),
        ),
      ),
    ).rejects.toMatchObject({ code: "INVALID_ROUTE_DOC", message: expect.stringContaining("must be PUT") });
  });

  it("a non-JSON allowContentTypes entry is a boot error on a session route; another POST with text/plain is 415", async () => {
    await expect(
      build((a) =>
        a.withTypeProvider<ZodTypeProvider>().post(
          "/api/v1/__probe/pages-files/plain",
          { config: { allowContentTypes: ["text/plain"] }, schema: ok("m3PlainSession", "session POST") },
          async () => ({ ok: true }),
        ),
      ),
    ).rejects.toMatchObject({ code: "INVALID_ROUTE_DOC", message: expect.stringContaining("signedUpload") });
    const app = await build((a) =>
      a.withTypeProvider<ZodTypeProvider>().post("/api/v1/__probe/pages-files/other", { schema: ok("m3OtherPost", "public POST") }, async () => ({ ok: true })),
    );
    try {
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/__probe/pages-files/other",
        headers: { ...APP_HEADERS, "content-type": "text/plain" },
        payload: "hello",
      });
      expect(res.statusCode).toBe(415);
      expect(ApiError.parse(res.json()).error.code).toBe("UNSUPPORTED_MEDIA_TYPE");
    } finally {
      await app.close();
    }
  });

  it("a form-urlencoded allowContentTypes entry boots on the public oauthToken route only", async () => {
    const config = { allowContentTypes: ["application/x-www-form-urlencoded"] };
    for (const [id, kind] of [
      ["m6FormPublicOther", "public POST"],
      ["m6FormSession", "session POST"],
    ] as const) {
      await expect(
        build((a) =>
          a.withTypeProvider<ZodTypeProvider>().post(`/api/v1/__probe/m6/${id}`, { config, schema: ok(id, kind) }, async () => ({ ok: true })),
        ),
      ).rejects.toMatchObject({ code: "INVALID_ROUTE_DOC", message: expect.stringContaining("oauthToken") });
    }
    // The real public oauthToken route (form-urlencoded in its config) must still boot under the guard.
    const app = await build((a) => {
      void a.register(oauthRoutes, { auth, appUrl: "http://localhost:4324" });
    });
    await app.close();
  });

  it("an unknown RouteAuth on a recorded operation is a boot error", async () => {
    const schema = ok("m3UnknownAuth", "public GET");
    Object.assign(documentedOperations().get("m3UnknownAuth") ?? {}, { auth: "anySession" });
    await expect(
      build((a) => a.withTypeProvider<ZodTypeProvider>().get("/api/v1/__probe/pages-files/unknown", { schema }, async () => ({ ok: true }))),
    ).rejects.toMatchObject({ code: "INVALID_ROUTE_DOC", message: expect.stringContaining("unknown auth") });
  });

  it("DELETE with a {} JSON body passes, without a body is 415; the mutation id is the header, never a body field", async () => {
    const app = await build((a) =>
      a.withTypeProvider<ZodTypeProvider>().delete(
        "/api/v1/__probe/pages-files/things",
        {
          schema: ok("m3SessionDelete", "session DELETE", {
            response: { status: 200, schema: MutationEcho, description: "ok", example: { clientMutationId: "m" } },
          }),
        },
        async (req) => ({ clientMutationId: req.actorCtx?.clientMutationId ?? "none" }),
      ),
    );
    const pin = { ...APP_HEADERS, cookie: "tn-fake=dev-1", "x-tn-account": "0", "x-tn-user": USER_A };
    try {
      const withBody = await app.inject({
        method: "DELETE",
        url: "/api/v1/__probe/pages-files/things",
        headers: { ...pin, "x-tn-mutation-id": "from-header_1" },
        payload: { clientMutationId: "from-body" },
      });
      expect(withBody.statusCode).toBe(200);
      expect(withBody.json()).toEqual({ clientMutationId: "from-header_1" });
      const noHeader = await app.inject({ method: "DELETE", url: "/api/v1/__probe/pages-files/things", headers: pin, payload: { clientMutationId: "from-body" } });
      expect(noHeader.json().clientMutationId).not.toBe("from-body");
      const empty = await app.inject({ method: "DELETE", url: "/api/v1/__probe/pages-files/things", headers: pin, payload: {} });
      expect(empty.statusCode).toBe(200);
      const bodiless = await app.inject({ method: "DELETE", url: "/api/v1/__probe/pages-files/things", headers: pin });
      expect(bodiless.statusCode).toBe(415);
      expect(ApiError.parse(bodiless.json()).error.code).toBe("UNSUPPORTED_MEDIA_TYPE");
    } finally {
      await app.close();
    }
  });

  it('keyBy "session" counts per first device session, not per address', async () => {
    const limit = { bucket: "probe-session", max: 2, windowMs: 60_000, keyBy: "session" } as const;
    const app = await build(
      (a) =>
        a.withTypeProvider<ZodTypeProvider>().get(
          "/api/v1/__probe/pages-files/files",
          { config: { rateLimit: limit }, schema: ok("m3SessionKeyed", "device GET") },
          async () => ({ ok: true }),
        ),
      async (a) => {
        await a.register(rateLimitPlugin, {});
      },
    );
    const get = (cookie?: string) =>
      app.inject({ method: "GET", url: "/api/v1/__probe/pages-files/files", headers: cookie === undefined ? {} : { cookie } });
    try {
      // Same IP (inject's 127.0.0.1) throughout: dev-1 and dev-2 have different first sessions.
      expect((await get("tn-fake=dev-1")).statusCode).toBe(200);
      expect((await get("tn-fake=dev-1")).statusCode).toBe(200);
      const limited = await get("tn-fake=dev-1");
      expect(limited.statusCode).toBe(429);
      expect(ApiError.parse(limited.json()).error.code).toBe("RATE_LIMITED");
      expect((await get("tn-fake=dev-2")).statusCode).toBe(200);
      // No session at all falls back to the client address (its own counter).
      expect((await get()).statusCode).toBe(200);
      expect((await get()).statusCode).toBe(200);
      expect((await get()).statusCode).toBe(429);
    } finally {
      await app.close();
    }
  });
});
