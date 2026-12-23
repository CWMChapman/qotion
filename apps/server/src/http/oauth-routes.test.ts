import crypto from "node:crypto";
import { ConsentId } from "@tn/core/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { buildTestApp } from "../../test/harness/app.ts";
import { closeTestDb, getTestDb } from "../../test/harness/db.ts";
import { TEST_SECRET_ENV } from "../../test/harness/test-env.ts";
import { newId } from "../ids.ts";
import { createAuth } from "../infra/auth/instance.ts";
import { testAuthPlugin } from "../infra/auth/test-auth-plugin.ts";
import { createJar, jarHeaders } from "../infra/auth/test-jar.ts";
import { oauthRoutes } from "./oauth-routes.ts";

const APP_URL = "http://localhost:4401";
const RESOURCE = `${APP_URL}/mcp`;
const REDIRECT_URI = "http://127.0.0.1:47999/cb";
const db = getTestDb();
afterAll(closeTestDb);

async function setup() {
  const auth = createAuth({
    db,
    appUrl: APP_URL,
    secret: TEST_SECRET_ENV.BETTER_AUTH_SECRET,
    isProduction: false,
    google: null,
    signupMode: { kind: "open" },
    newId,
    extraPlugins: [testAuthPlugin()],
    testAuth: true,
    oauth: { enabled: true },
  });
  auth.oauth!.setConsentResolver(async () => ConsentId.parse(newId()));
  const app = await buildTestApp({
    plugins: [{ plugin: oauthRoutes, opts: { auth, appUrl: APP_URL } }],
  });
  return { auth, app };
}

function pkcePair() {
  const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

describe("oauthRegister", () => {
  it("registers a public client and returns raw OAuthErrorBody on invalid metadata", async () => {
    const { app } = await setup();
    const ok = await app.inject({
      method: "POST",
      url: "/api/auth/oauth2/register",
      payload: { client_name: "RouteClient", redirect_uris: [REDIRECT_URI] },
    });
    expect(ok.statusCode).toBe(201);
    const created = ok.json() as { client_id: string; token_endpoint_auth_method: string };
    expect(created.client_id.length).toBeGreaterThan(0);
    expect(created.token_endpoint_auth_method).toBe("none");

    const bad = await app.inject({
      method: "POST",
      url: "/api/auth/oauth2/register",
      payload: { client_name: "BadClient", redirect_uris: ["http://evil.example/cb"] },
    });
    expect(bad.statusCode).toBe(400);
    const errBody = bad.json() as { error: string; error_description?: string };
    expect(errBody.error).toBe("invalid_redirect_uri");
    await app.close();
  });
});

describe("oauthRegister with real client metadata (ADR 0010)", () => {
  it("accepts mcp-remote's registration, dropping metadata it does not use", async () => {
    const { app } = await setup();
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/oauth2/register",
      // The body mcp-remote 0.17 sends, as captured against a local server.
      payload: {
        redirect_uris: ["http://localhost:22724/oauth/callback"],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        client_name: "MCP CLI Proxy",
        client_uri: "https://github.com/modelcontextprotocol/mcp-cli",
        software_id: "2e6dc280-f3c3-4e01-99a7-8181dbd1d23d",
        software_version: "0.17.4",
        scope: "openid profile email offline_access",
        logo_uri: "https://evil.example/logo.png",
        application_type: "native",
      },
    });
    expect(res.statusCode).toBe(201);
    const created = res.json() as Record<string, unknown>;
    expect(created.client_name).toBe("MCP CLI Proxy");
    for (const dropped of ["client_uri", "logo_uri", "software_id", "software_version"]) expect(created[dropped]).toBeUndefined();
    await app.close();
  });

  it("still refuses what matters: a non-loopback http redirect and a confidential client", async () => {
    const { app } = await setup();
    const register = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: "/api/auth/oauth2/register", payload });
    expect((await register({ client_name: "X", redirect_uris: ["http://evil.example/cb"], client_uri: "https://x.test" })).statusCode).toBe(400);
    expect((await register({ client_name: "X", redirect_uris: [REDIRECT_URI], token_endpoint_auth_method: "client_secret_basic" })).statusCode).toBe(400);
    expect((await register({ client_name: "X", redirect_uris: [REDIRECT_URI], grant_types: ["client_credentials"] })).statusCode).toBe(400);
    await app.close();
  });
});

describe("oauthAuthorize", () => {
  it("redirects with Location to /sign-in when signed out or /oauth/consent when signed in", async () => {
    const { auth, app } = await setup();
    const reg = await app.inject({
      method: "POST",
      url: "/api/auth/oauth2/register",
      payload: { client_name: "AuthClient", redirect_uris: [REDIRECT_URI] },
    });
    const { client_id: clientId } = reg.json() as { client_id: string };
    const { challenge } = pkcePair();

    const res = await app.inject({
      method: "GET",
      url: "/api/auth/oauth2/authorize",
      query: {
        response_type: "code",
        client_id: clientId,
        redirect_uri: REDIRECT_URI,
        code_challenge: challenge,
        code_challenge_method: "S256",
        resource: RESOURCE,
      },
    });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toContain("/sign-in?");

    const jar = createJar();
    await jar.post({ auth, appUrl: APP_URL }, "/api/auth/tn-test-auth/sign-in", {
      email: `route-${newId()}@test.local`,
      name: "Route User",
    });
    const signedIn = await app.inject({
      method: "GET",
      url: "/api/auth/oauth2/authorize",
      headers: { cookie: jarHeaders(jar).get("cookie") ?? "" },
      query: {
        response_type: "code",
        client_id: clientId,
        redirect_uri: REDIRECT_URI,
        code_challenge: challenge,
        code_challenge_method: "S256",
        resource: RESOURCE,
      },
    });
    expect(signedIn.statusCode).toBe(302);
    expect(signedIn.headers.location).toContain("/oauth/consent?");
    await app.close();
  });
});

describe("oauthToken", () => {
  it("exchanges form-encoded code for tokens and returns raw invalid_grant for bad code", async () => {
    const { auth, app } = await setup();
    const reg = await app.inject({
      method: "POST",
      url: "/api/auth/oauth2/register",
      payload: { client_name: "TokenClient", redirect_uris: [REDIRECT_URI] },
    });
    const { client_id: clientId } = reg.json() as { client_id: string };
    const { verifier, challenge } = pkcePair();

    const bad = await app.inject({
      method: "POST",
      url: "/api/auth/oauth2/token",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: new URLSearchParams({
        grant_type: "authorization_code",
        code: "bad-code",
        code_verifier: verifier,
        redirect_uri: REDIRECT_URI,
        client_id: clientId,
        resource: RESOURCE,
      }).toString(),
    });
    expect(bad.statusCode).toBe(400);
    expect((bad.json() as { error: string }).error).toBe("invalid_grant");

    const jar = createJar();
    await jar.post({ auth, appUrl: APP_URL }, "/api/auth/tn-test-auth/sign-in", {
      email: `tok-${newId()}@test.local`,
      name: "Token User",
    });
    const authRes = await app.inject({
      method: "GET",
      url: "/api/auth/oauth2/authorize",
      headers: { cookie: jarHeaders(jar).get("cookie") ?? "" },
      query: {
        response_type: "code",
        client_id: clientId,
        redirect_uri: REDIRECT_URI,
        scope: "openid offline_access",
        code_challenge: challenge,
        code_challenge_method: "S256",
        resource: RESOURCE,
      },
    });
    const oauthQuery = (authRes.headers.location ?? "").split("?")[1] ?? "";
    const { redirectUri } = await auth.oauth!.acceptConsent({
      headers: jarHeaders(jar),
      oauthQuery,
      accept: true,
    });
    const code = new URL(redirectUri).searchParams.get("code") ?? "";

    const ok = await app.inject({
      method: "POST",
      url: "/api/auth/oauth2/token",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
        redirect_uri: REDIRECT_URI,
        client_id: clientId,
        resource: RESOURCE,
      }).toString(),
    });
    expect(ok.statusCode).toBe(200);
    const tokJson = ok.json() as { access_token: string; token_type: string; refresh_token: string };
    expect(tokJson.token_type).toBe("Bearer");
    expect(tokJson.access_token.length).toBeGreaterThan(0);
    expect(tokJson.refresh_token.length).toBeGreaterThan(0);
    await app.close();
  });
});

type OpenApiSpec = {
  paths: Record<
    string,
    Record<string, { operationId?: string; summary?: string; responses?: Record<string, { content?: Record<string, { example?: unknown }> }> }>
  >;
};

function assertOAuthSpecOps(spec: OpenApiSpec): void {
  const ops = [
    { path: "/api/auth/oauth2/register", method: "post", id: "oauthRegister", status: "201" },
    { path: "/api/auth/oauth2/authorize", method: "get", id: "oauthAuthorize", status: "302" },
    { path: "/api/auth/oauth2/token", method: "post", id: "oauthToken", status: "200" },
  ];
  for (const op of ops) {
    const entry = spec.paths[op.path]?.[op.method];
    expect(entry?.operationId).toBe(op.id);
    expect(entry?.summary?.length).toBeGreaterThan(0);
    if (op.status !== "302") {
      expect(entry?.responses?.[op.status]?.content?.["application/json"]?.example).toBeDefined();
    }
  }
}

describe("OAuth allowlist and OpenAPI", () => {
  it("keeps non-allowlisted /api/auth/* routes 404 and documents the 3 OAuth operations", async () => {
    const { app } = await setup();
    const blocked: Array<{ method: "GET" | "POST"; url: string }> = [
      { method: "POST", url: "/api/auth/oauth2/consent" },
      { method: "GET", url: "/api/auth/jwks" },
      { method: "GET", url: "/api/auth/token" },
      { method: "POST", url: "/api/auth/sign-in/email" },
      { method: "POST", url: "/api/auth/oauth2/introspect" },
    ];
    for (const req of blocked) {
      const res = await app.inject({ method: req.method, url: req.url });
      expect(res.statusCode).toBe(404);
    }

    const specRes = await app.inject({ method: "GET", url: "/api/v1/openapi.json" });
    expect(specRes.statusCode).toBe(200);
    assertOAuthSpecOps(specRes.json() as OpenApiSpec);
    await app.close();
  });
});
