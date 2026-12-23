import { ACCOUNT_HEADER, USER_HEADER, UserId } from "@tn/core/contracts";
import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { afterAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { buildTestApp } from "../../../test/harness/app.ts";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import { TEST_SECRET_ENV } from "../../../test/harness/test-env.ts";
import { newId } from "../../ids.ts";
import { createAuth } from "../../infra/auth/instance.ts";
import { createJar, jarHeaders, type Jar } from "../../infra/auth/test-jar.ts";
import { account } from "../../modules/identity/tables.ts";
import { getUsersByIds } from "../../modules/identity/users.ts";
import { ctxPlugin } from "../ctx.ts";
import { requireActor } from "../request-ctx.ts";
import { routeSchema } from "../route-doc.ts";
import { ensureTestUser, signInRoutes, testAuthPlugin } from "./sign-in.ts";

const APP_URL = "http://localhost:4322";
const APP_HOST = new URL(APP_URL).host;
const db = getTestDb();
afterAll(closeTestDb);

function makeAuth(appUrl: string = APP_URL) {
  return createAuth({
    db,
    appUrl,
    secret: TEST_SECRET_ENV.BETTER_AUTH_SECRET,
    isProduction: false,
    google: null,
    signupMode: { kind: "open" },
    newId,
    extraPlugins: [testAuthPlugin()],
    testAuth: true,
  });
}

const ProbeResponse = z.object({ userId: UserId, accountIndex: z.number().int() }).meta({ id: "TestProbeResponse" });

const probeRoutes: FastifyPluginAsync = async (app) => {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  typed.get(
    "/probe",
    {
      schema: routeSchema({
        operationId: "testSignInProbe",
        summary: "Probe pinned session",
        description: "Test-only probe route that returns the pinned actor userId and accountIndex.",
        tags: ["test-only"],
        auth: "session",
        response: {
          status: 200,
          schema: ProbeResponse,
          description: "Pinned actor",
          example: { userId: "01950000-0000-7000-8000-000000000001", accountIndex: 0 },
        },
        errors: [],
      }),
    },
    async (req) => {
      const ctx = requireActor(req);
      if (ctx.actor.kind !== "user") throw new Error("Expected user actor");
      return { userId: ctx.actor.userId, accountIndex: ctx.accountIndex };
    },
  );
};

function absorbInjectCookies(jar: Jar, setCookieHeader: string | string[] | undefined): void {
  if (setCookieHeader === undefined) return;
  const headers = new Headers();
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  for (const line of list) headers.append("set-cookie", line);
  jar.absorb(new Response(null, { headers }));
}

async function setup(appUrl: string = APP_URL, invited: readonly string[] = []) {
  const auth = makeAuth(appUrl);
  const wrapper: FastifyPluginAsync = async (instance) => {
    await instance.register(ctxPlugin, { auth, newId });
    const hasPendingInvite = async (email: string) => invited.includes(email);
    await instance.register(signInRoutes({ auth, appUrl, hasPendingInvite }), { prefix: "/api/test" });
    await instance.register(probeRoutes, { prefix: "/api/test" });
  };
  const app = await buildTestApp({ plugins: [{ plugin: wrapper }] });
  return { auth, app };
}

describe("testSignIn", () => {
  it("signs in A and B into multi-session, returns accountIndex and created, and pins via ctxPlugin", async () => {
    const { auth, app } = await setup();
    try {
      const jar = createJar();
      const emailA = `alice-${newId()}@test.local`;
      const emailB = `bob-${newId()}@test.local`;

      const postSignIn = async (email: string, name: string) => {
        const res = await app.inject({
          method: "POST",
          url: "/api/test/sign-in",
          headers: {
            host: APP_HOST,
            "content-type": "application/json",
            ...(jar.cookies.size > 0 ? { cookie: jar.header() } : {}),
          },
          payload: { email, name },
        });
        absorbInjectCookies(jar, res.headers["set-cookie"]);
        return res;
      };

      const resA1 = await postSignIn(emailA, "Alice");
      expect(resA1.statusCode).toBe(200);
      const bodyA1 = resA1.json() as { userId: string; accountIndex: number; created: boolean };
      expect(bodyA1.accountIndex).toBe(0);
      expect(bodyA1.created).toBe(true);

      const resB = await postSignIn(emailB, "Bob");
      expect(resB.statusCode).toBe(200);
      const bodyB = resB.json() as { userId: string; accountIndex: number; created: boolean };
      expect(bodyB.accountIndex).toBe(1);
      expect(bodyB.created).toBe(true);

      const accounts = await auth.listAccounts(jarHeaders(jar));
      expect(accounts.map((a) => a.user.id)).toEqual([bodyA1.userId, bodyB.userId]);

      const probe0A = await app.inject({
        method: "GET",
        url: "/api/test/probe",
        headers: { cookie: jar.header(), [ACCOUNT_HEADER]: "0", [USER_HEADER]: bodyA1.userId },
      });
      expect(probe0A.statusCode).toBe(200);
      expect(probe0A.json()).toEqual({ userId: bodyA1.userId, accountIndex: 0 });

      const probe0B = await app.inject({
        method: "GET",
        url: "/api/test/probe",
        headers: { cookie: jar.header(), [ACCOUNT_HEADER]: "0", [USER_HEADER]: bodyB.userId },
      });
      expect(probe0B.statusCode).toBe(409);
      expect((probe0B.json() as { error: { code: string } }).error.code).toBe("ACCOUNT_MISMATCH");

      const probe1B = await app.inject({
        method: "GET",
        url: "/api/test/probe",
        headers: { cookie: jar.header(), [ACCOUNT_HEADER]: "1", [USER_HEADER]: bodyB.userId },
      });
      expect(probe1B.statusCode).toBe(200);
      expect(probe1B.json()).toEqual({ userId: bodyB.userId, accountIndex: 1 });

      const probeMissing = await app.inject({
        method: "GET",
        url: "/api/test/probe",
        headers: { cookie: jar.header(), [USER_HEADER]: bodyA1.userId },
      });
      expect(probeMissing.statusCode).toBe(400);

      // Repeat sign-in for A returns created: false and the same userId.
      const resA2 = await postSignIn(emailA, "Alice");
      expect(resA2.statusCode).toBe(200);
      const bodyA2 = resA2.json() as { userId: string; accountIndex: number; created: boolean };
      expect(bodyA2.userId).toBe(bodyA1.userId);
      expect(bodyA2.created).toBe(false);
    } finally {
      await app.close();
    }
  });

  it("rejects non-@test.local email (400), Google-linked user (403), and mismatched Host (404)", async () => {
    const { auth, app } = await setup();
    try {
      const badEmail = await app.inject({
        method: "POST",
        url: "/api/test/sign-in",
        headers: { host: APP_HOST, "content-type": "application/json" },
        payload: { email: "nobody@example.com", name: "Nobody" },
      });
      expect(badEmail.statusCode).toBe(400);

      const googleEmail = `google-${newId()}@test.local`;
      const googleUserId = await ensureTestUser(auth, { email: googleEmail, name: "Google User" });
      await db.orm.insert(account).values({
        id: newId(),
        accountId: `google-${googleUserId}`,
        providerId: "google",
        userId: googleUserId,
      });

      const googleRes = await app.inject({
        method: "POST",
        url: "/api/test/sign-in",
        headers: { host: APP_HOST, "content-type": "application/json" },
        payload: { email: googleEmail, name: "Google User" },
      });
      expect(googleRes.statusCode).toBe(403);

      const evilHost = await app.inject({
        method: "POST",
        url: "/api/test/sign-in",
        headers: { host: "evil.example", "content-type": "application/json" },
        payload: { email: `ok-${newId()}@test.local`, name: "Ok" },
      });
      expect(evilHost.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it("refuses an invited address on a tailnet APP_URL only (33.T)", async () => {
    const invitee = `invitee-${newId()}@test.local`;
    const signInStatus = async (appUrl: string, email: string) => {
      const { app } = await setup(appUrl, [invitee]);
      try {
        const res = await app.inject({
          method: "POST",
          url: "/api/test/sign-in",
          headers: { host: new URL(appUrl).host, "content-type": "application/json" },
          payload: { email, name: "Invitee" },
        });
        return res.statusCode;
      } finally {
        await app.close();
      }
    };
    const tailnet = "http://100.101.102.103:4322";
    expect(await signInStatus(tailnet, invitee)).toBe(403);
    expect(await signInStatus(tailnet, `other-${newId()}@test.local`)).toBe(200);
    expect(await signInStatus(APP_URL, invitee)).toBe(200);
  });

  it("the sixth sign-in on a device is 409 ACCOUNT_LIMIT and creates no user or session (S2)", async () => {
    const { app } = await setup();
    try {
      const jar = createJar();
      const sixthEmail = `dev5-${newId()}@test.local`;
      const signInAs = async (label: string, email = `${label}-${newId()}@test.local`) => {
        const res = await app.inject({
          method: "POST",
          url: "/api/test/sign-in",
          headers: { host: APP_HOST, "content-type": "application/json", ...(jar.cookies.size > 0 ? { cookie: jar.header() } : {}) },
          payload: { email, name: label },
        });
        absorbInjectCookies(jar, res.headers["set-cookie"]);
        return res;
      };
      for (let i = 0; i < 5; i += 1) expect((await signInAs(`dev${i}`)).statusCode).toBe(200);
      const sixth = await signInAs("dev5", sixthEmail);
      expect(sixth.statusCode).toBe(409);
      expect((sixth.json() as { error: { code: string } }).error.code).toBe("ACCOUNT_LIMIT");
      const created = await db.pool.query<{ n: string }>('select count(*) as n from "user" where email = $1', [sixthEmail]);
      expect(created.rows[0]?.n).toBe("0");
    } finally {
      await app.close();
    }
  });

  it("ensureTestUser is idempotent and marks the user emailVerified = true", async () => {
    const auth = makeAuth();
    const email = `ensure-${newId()}@test.local`;
    const id1 = await ensureTestUser(auth, { email, name: "Ensure User" });
    const id2 = await ensureTestUser(auth, { email, name: "Ensure User" });
    expect(id2).toBe(id1);

    const [record] = await getUsersByIds(db, [id1]);
    expect(record).toBeDefined();
    expect(record!.emailVerified).toBe(true);
  });
});
