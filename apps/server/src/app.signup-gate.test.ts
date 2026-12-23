import { ApiError } from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { closeTestDb, getTestDb } from "../test/harness/db.ts";
import { buildApp } from "./app.ts";
import { loadEnv } from "./env.ts";
import { newId } from "./ids.ts";
import { createAuth } from "./infra/auth/instance.ts";
import { testAuthPlugin } from "./http/test-routes/index.ts";
import { TEST_SECRET_ENV } from "../test/harness/test-env.ts";
import { seedWorkspace } from "./modules/workspaces/test-helpers.ts";
import { invitations } from "./modules/workspaces/tables.ts";

const db = getTestDb();
afterAll(closeTestDb);
const open: FastifyInstance[] = [];

const env = loadEnv({
  NODE_ENV: "test",
  DATABASE_URL: loadEnv().databaseUrl,
  LOG_LEVEL: "warn",
  WEB_MODE: "off",
  TEST_AUTH: "1",
  MAILER: "memory",
  SIGNUP_MODE: "invite-only",
  ...TEST_SECRET_ENV,
});
const ORIGIN = new URL(env.appUrl).origin;

async function build(): Promise<{ app: FastifyInstance; setGate: (fn: ((email: string) => Promise<boolean>) | null) => void }> {
  const auth = createAuth({
    db,
    appUrl: env.appUrl,
    secret: env.betterAuthSecret,
    isProduction: false,
    google: null,
    signupMode: env.signupMode,
    newId,
    extraPlugins: [testAuthPlugin()],
    testAuth: true,
  });
  const before = globalThis.__TN_TEST_ROUTES__;
  globalThis.__TN_TEST_ROUTES__ = true;
  try {
    const app = await buildApp({
      env,
      db,
      logger: false,
      web: { mode: "off", webRoot: "", host: env.host, hmrPort: false, cacheDir: "" },
      ports: { auth },
    });
    await app.ready();
    open.push(app);
    return { app, setGate: (fn) => auth.setSignupGate(fn) };
  } finally {
    globalThis.__TN_TEST_ROUTES__ = before;
  }
}

async function signIn(app: FastifyInstance, email: string) {
  return app.inject({
    method: "POST",
    url: "/api/test/sign-in",
    headers: { origin: ORIGIN, host: new URL(ORIGIN).host, "content-type": "application/json" },
    payload: { email, name: "Invitee" },
  });
}

type Seed = { email: string | null; expiresInMs?: number; revoked?: boolean };

async function seedInvitation(workspaceId: string, invitedBy: string, seed: Seed): Promise<void> {
  const id = newId();
  await db.orm.insert(invitations).values({
    id,
    workspaceId,
    email: seed.email,
    role: "member",
    mode: seed.email === null ? "any" : "strict",
    nonce: `nonce-${id}`,
    tokenHash: `hash-${id}`,
    invitedBy,
    expiresAt: new Date(Date.now() + (seed.expiresInMs ?? 3_600_000)),
    revokedAt: seed.revoked === true ? new Date() : null,
  });
}

function tag(): string {
  return newId().replaceAll("-", "").slice(-12);
}

afterEach(async () => {
  await Promise.all(open.splice(0).map((app) => app.close()));
});

describe("SIGNUP_MODE=invite-only gate (composition root)", () => {
  it("allows an invited address, matched case-insensitively", async () => {
    const { app } = await build();
    const ws = await seedWorkspace(db);
    const t = tag();
    await seedInvitation(ws.workspaceId, ws.userId, { email: `bob-${t}@test.local` });
    const res = await signIn(app, `Bob-${t}@Test.local`);
    expect(res.statusCode).toBe(200);
  });

  it.each<[string, Seed | null]>([
    ["revoked", { email: "revoked", revoked: true }],
    ["expired", { email: "expired", expiresInMs: -1000 }],
    ["link-only", { email: null }],
    ["not invited at all", null],
  ])("refuses a %s invitation with SIGNUP_CLOSED", async (_name, seed) => {
    const { app } = await build();
    const ws = await seedWorkspace(db);
    const email = `nope-${tag()}@test.local`;
    if (seed !== null) await seedInvitation(ws.workspaceId, ws.userId, { ...seed, email: seed.email === null ? null : email });
    const res = await signIn(app, email);
    expect(res.statusCode).toBe(403);
    expect(ApiError.parse(res.json()).error.code).toBe("SIGNUP_CLOSED");
  });

  it("refuses everyone when the gate is replaced by a throwing function", async () => {
    const { app, setGate } = await build();
    const ws = await seedWorkspace(db);
    const email = `ok-${tag()}@test.local`;
    await seedInvitation(ws.workspaceId, ws.userId, { email });
    setGate(async () => {
      throw new Error("boom");
    });
    const res = await signIn(app, email);
    expect(res.statusCode).toBe(403);
    expect(ApiError.parse(res.json()).error.code).toBe("SIGNUP_CLOSED");
  });
});
