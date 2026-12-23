import { afterAll, describe, expect, it } from "vitest";
import { buildTestApp } from "../../test/harness/app.ts";
import { closeTestDb, getTestDb } from "../../test/harness/db.ts";
import { TEST_SECRET_ENV } from "../../test/harness/test-env.ts";
import { newId } from "../ids.ts";
import { createAuth } from "../infra/auth/instance.ts";
import { oauthWellKnownPlugin } from "./oauth-well-known.ts";

const APP_URL = "http://localhost:4401";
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
    testAuth: false,
    oauth: { enabled: true },
  });
  return buildTestApp({
    plugins: [{ plugin: oauthWellKnownPlugin, opts: { auth, appUrl: APP_URL } }],
  });
}

describe("oauthProtectedResource", () => {
  it("returns RFC 9728 metadata without scopes_supported", async () => {
    const app = await setup();
    const res = await app.inject({ method: "GET", url: "/.well-known/oauth-protected-resource" });
    expect(res.statusCode).toBe(200);
    const body = res.json() as Record<string, unknown>;
    expect(body["resource"]).toBe(`${APP_URL}/mcp`);
    expect(body["authorization_servers"]).toEqual([`${APP_URL}/api/auth`]);
    expect(body["bearer_methods_supported"]).toEqual(["header"]);
    expect("scopes_supported" in body).toBe(false);
    await app.close();
  });
});

describe("oauthProtectedResourceMcp", () => {
  it("returns RFC 9728 metadata at /mcp suffix", async () => {
    const app = await setup();
    const res = await app.inject({ method: "GET", url: "/.well-known/oauth-protected-resource/mcp" });
    expect(res.statusCode).toBe(200);
    const body = res.json() as Record<string, unknown>;
    expect(body["resource"]).toBe(`${APP_URL}/mcp`);
    expect(body["authorization_servers"]).toEqual([`${APP_URL}/api/auth`]);
    expect("scopes_supported" in body).toBe(false);
    await app.close();
  });
});

describe("oauthAuthorizationServer", () => {
  it("returns RFC 8414 metadata with hidden endpoints stripped", async () => {
    const app = await setup();
    const res = await app.inject({ method: "GET", url: "/.well-known/oauth-authorization-server" });
    expect(res.statusCode).toBe(200);
    const body = res.json() as Record<string, unknown>;
    expect(body["issuer"]).toBe(`${APP_URL}/api/auth`);
    expect(body["code_challenge_methods_supported"]).toEqual(["S256"]);
    expect(body["token_endpoint_auth_methods_supported"]).toEqual(["none"]);
    expect(body["registration_endpoint"]).toBe(`${APP_URL}/api/auth/oauth2/register`);
    for (const hidden of ["jwks_uri", "introspection_endpoint", "revocation_endpoint", "userinfo_endpoint", "end_session_endpoint"]) {
      expect(hidden in body).toBe(false);
    }
    await app.close();
  });
});

describe("oauthAuthorizationServerIssuerPath", () => {
  it("returns RFC 8414 metadata at /api/auth suffix and documents all 4 routes in OpenAPI", async () => {
    const app = await setup();
    const res = await app.inject({ method: "GET", url: "/.well-known/oauth-authorization-server/api/auth" });
    expect(res.statusCode).toBe(200);
    const body = res.json() as Record<string, unknown>;
    expect(body["issuer"]).toBe(`${APP_URL}/api/auth`);
    expect(body["token_endpoint_auth_methods_supported"]).toEqual(["none"]);

    const specRes = await app.inject({ method: "GET", url: "/api/v1/openapi.json" });
    expect(specRes.statusCode).toBe(200);
    const spec = specRes.json() as {
      paths: Record<string, Record<string, { operationId?: string; summary?: string; responses?: Record<string, { content?: Record<string, { example?: unknown }> }> }>>;
    };
    const ops = [
      { path: "/.well-known/oauth-protected-resource", id: "oauthProtectedResource" },
      { path: "/.well-known/oauth-protected-resource/mcp", id: "oauthProtectedResourceMcp" },
      { path: "/.well-known/oauth-authorization-server", id: "oauthAuthorizationServer" },
      { path: "/.well-known/oauth-authorization-server/api/auth", id: "oauthAuthorizationServerIssuerPath" },
    ];
    for (const op of ops) {
      const entry = spec.paths[op.path]?.["get"];
      expect(entry?.operationId).toBe(op.id);
      expect(entry?.summary?.length).toBeGreaterThan(0);
      expect(entry?.responses?.["200"]?.content?.["application/json"]?.example).toBeDefined();
    }
    await app.close();
  });
});
