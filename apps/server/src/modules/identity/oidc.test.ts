import { AccountsResponse, ApiError, OidcSignInResponse } from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp } from "../../../test/harness/app.ts";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import { startFakeOidc, type OidcPerson } from "../../../test/harness/fake-oidc.ts";
import { ctxPlugin } from "../../http/ctx.ts";
import { metaPlugin } from "../../http/meta.ts";
import { newId } from "../../ids.ts";
import { createAuth, type CreateAuthOptions } from "../../infra/auth/instance.ts";
import { createJar } from "../../infra/auth/test-jar.ts";
import { createProfileService, identityRoutes } from "./index.ts";

const APP_URL = "http://localhost:4322";
const CLIENT = { id: "qotion", secret: "client-secret" };
const db = getTestDb();
const apps: FastifyInstance[] = [];
let idp: Awaited<ReturnType<typeof startFakeOidc>>;
let app: FastifyInstance;

async function makeApp(over: Partial<CreateAuthOptions> = {}): Promise<FastifyInstance> {
  const oidc = { issuer: idp.issuer, clientId: CLIENT.id, clientSecret: CLIENT.secret, name: "Pocket ID" };
  const auth = createAuth({ db, appUrl: APP_URL, secret: "s".repeat(40), isProduction: false, google: null, oidc, signupMode: { kind: "open" }, newId, testAuth: false, ...over });
  const made = await buildTestApp({
    plugins: [
      {
        plugin: async (instance) => {
          await instance.register(ctxPlugin, { auth, newId });
          await instance.register(metaPlugin, { version: "1", capabilities: auth.capabilities });
          await instance.register(identityRoutes({ auth, profile: createProfileService({ db }) }));
        },
      },
    ],
  });
  apps.push(made);
  return made;
}

beforeAll(async () => {
  idp = await startFakeOidc(CLIENT);
  app = await makeApp();
});
afterEach(() => {
  Object.assign(idp.tweaks, { forgedSignature: false, audience: null, nonce: null });
});
afterAll(async () => {
  for (const each of apps) await each.close();
  await idp.close();
  await closeTestDb();
});

const person = (over: Partial<OidcPerson> = {}): OidcPerson => ({ sub: newId(), email: `ada-${newId()}@example.test`, email_verified: true, name: "Ada", ...over });
const start = (on: FastifyInstance, next = "/u/0/w/home") =>
  on.inject({ method: "POST", url: "/api/v1/accounts/oidc", headers: { origin: APP_URL, host: "localhost:4322", "content-type": "application/json" }, payload: { next } });

type Injected = Awaited<ReturnType<typeof start>>;
const cookiesOf = (res: Injected): Headers => {
  const headers = new Headers();
  for (const line of [res.headers["set-cookie"] ?? []].flat()) headers.append("set-cookie", line);
  return headers;
};

/** The whole browser trip: start, approve at the provider, come back. */
async function signIn(who: OidcPerson, on = app) {
  const jar = createJar();
  const started = await start(on);
  expect(started.statusCode).toBe(200);
  jar.absorb(new Response(null, { headers: cookiesOf(started) }));
  const back = idp.approve(OidcSignInResponse.parse(started.json()).url, who);
  const res = await on.inject({ method: "GET", url: back, headers: { host: "localhost:4322", cookie: jar.header() } });
  jar.absorb(new Response(null, { headers: cookiesOf(res) }));
  const accounts = await on.inject({ method: "GET", url: "/api/v1/accounts", headers: { cookie: jar.header() } });
  return { location: res.headers["location"], accounts: AccountsResponse.parse(accounts.json()).accounts };
}

describe("startOidcSignIn", () => {
  it("sends the browser to the provider with PKCE and a nonce, and tells clients what to call it", async () => {
    const url = new URL(OidcSignInResponse.parse((await start(app)).json()).url);
    expect(url.origin).toBe(idp.issuer);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ client_id: CLIENT.id, response_type: "code", code_challenge_method: "S256", redirect_uri: `${APP_URL}/api/auth/callback/oidc` });
    expect(url.searchParams.get("nonce")).toBeTruthy();
    expect(url.searchParams.get("scope")?.split(" ").sort()).toEqual(["email", "openid", "profile"]);
    expect((await app.inject({ method: "GET", url: "/api/v1/meta" })).json()).toMatchObject({ capabilities: { oidc: { name: "Pocket ID" } } });
  });

  it("is NOT_FOUND without a provider and refuses a next outside the app", async () => {
    const none = await makeApp({ oidc: null });
    expect(ApiError.parse((await start(none)).json()).error.code).toBe("NOT_FOUND");
    expect((await start(app, "//evil.example")).statusCode).toBe(400);
  });
});

describe("a provider that is down", () => {
  it("fails the sign-in but not the server, and works once the provider is back", async () => {
    await idp.pause();
    const early = await makeApp();
    expect((await start(early)).statusCode).toBeGreaterThanOrEqual(400);
    expect((await early.inject({ method: "GET", url: "/api/v1/accounts" })).statusCode).toBe(200);
    await idp.resume();
    expect((await signIn(person(), early)).accounts).toHaveLength(1);
  });
});

describe("oidcCallback", () => {
  it("creates an account once, then signs the same person into it even after their email changes", async () => {
    const ada = person();
    const first = await signIn(ada);
    expect(first.location).toBe("/sign-in/done?new=1&next=%2Fu%2F0%2Fw%2Fhome");
    expect(first.accounts).toMatchObject([{ email: ada.email, name: "Ada" }]);
    const again = await signIn({ ...ada, email: `new-${newId()}@example.test` });
    expect(again.location).toBe("/sign-in/done?next=%2Fu%2F0%2Fw%2Fhome");
    expect(again.accounts[0]?.userId).toBe(first.accounts[0]?.userId);
  });

  it("never opens an existing account because the email matches", async () => {
    const email = `victim-${newId()}@example.test`;
    const userId = newId();
    await db.pool.query(`INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at) VALUES ($1, 'Victim', $2, true, now(), now())`, [userId, email]);
    await db.pool.query(`INSERT INTO account (id, account_id, provider_id, user_id, created_at, updated_at) VALUES ($1, $2, 'google', $3, now(), now())`, [newId(), newId(), userId]);
    expect(await signIn(person({ email }))).toEqual({ location: "/sign-in?error=oidc", accounts: [] });

    const ada = person();
    await signIn(ada);
    expect(await signIn(person({ email: ada.email ?? "" }))).toEqual({ location: "/sign-in?error=oidc", accounts: [] });
  });

  it.each([
    ["an unverified email", { email_verified: false }],
    ["no word on whether the email is verified", { email_verified: undefined }],
  ])("refuses a new person with %s", async (_label, over) => {
    expect(await signIn(person(over as Partial<OidcPerson>))).toEqual({ location: "/sign-in?error=oidc", accounts: [] });
  });

  it.each([
    ["signed by another key", { forgedSignature: true }],
    ["meant for another app", { audience: "another-app" }],
    ["carrying another sign-in's nonce", { nonce: "stale" }],
  ])("refuses an ID token %s", async (_label, tweak) => {
    Object.assign(idp.tweaks, tweak);
    expect(await signIn(person())).toEqual({ location: "/sign-in?error=oidc", accounts: [] });
  });

  it("follows SIGNUP_MODE", async () => {
    const closed = await makeApp({ signupMode: { kind: "domains", domains: ["other.test"] } });
    expect((await signIn(person(), closed)).accounts).toEqual([]);
  });

  it("falls back to the username when the provider sends no name", async () => {
    expect((await signIn(person({ name: undefined, preferred_username: "ada.l" } as Partial<OidcPerson>))).accounts[0]?.name).toBe("ada.l");
  });

  it("refuses a callback nobody started", async () => {
    const res = await app.inject({ method: "GET", url: "/api/auth/callback/oidc?code=abc&state=bad", headers: { host: "localhost:4322" } });
    expect([res.statusCode, res.headers["location"], res.headers["set-cookie"]]).toEqual([302, "/sign-in?error=oidc", undefined]);
  });
});
