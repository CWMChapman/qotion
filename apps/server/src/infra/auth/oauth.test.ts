import crypto from "node:crypto";
import { ConsentId } from "@tn/core/contracts";
import { decodeJwt, SignJWT } from "jose";
import { afterAll, describe, expect, it, vi } from "vitest";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import { TEST_SECRET_ENV } from "../../../test/harness/test-env.ts";
import { newId } from "../../ids.ts";
import { createAuth } from "./instance.ts";
import type { Auth } from "./port.ts";
import { testAuthPlugin } from "./test-auth-plugin.ts";
import { createJar, jarHeaders } from "./test-jar.ts";

const APP_URL = "http://localhost:4401";
const RESOURCE = `${APP_URL}/mcp`;
const REDIRECT_URI = "http://127.0.0.1:47999/cb";
const db = getTestDb();
afterAll(closeTestDb);

function makeOAuthAuth() {
  return createAuth({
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
}

function pkcePair() {
  const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

async function registerClient(auth: Auth, body: Record<string, unknown>) {
  return auth.handle(
    new Request(`${APP_URL}/api/auth/oauth2/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

async function signInUser(auth: Auth) {
  const jar = createJar();
  const res = await jar.post({ auth, appUrl: APP_URL }, "/api/auth/tn-test-auth/sign-in", {
    email: `oauth-${newId()}@test.local`,
    name: "OAuth Tester",
  });
  expect(res.status).toBe(200);
  const { userId } = (await res.json()) as { userId: string };
  return { jar, userId };
}

async function startAuthorize(auth: Auth, jar: ReturnType<typeof createJar>, params: Record<string, string>) {
  const url = new URL(`${APP_URL}/api/auth/oauth2/authorize`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return auth.handle(new Request(url.toString(), { method: "GET", headers: jarHeaders(jar) }));
}

function extractLocationUrl(res: Response, jsonBody?: unknown): string {
  const loc = res.headers.get("location");
  if (loc !== null) return loc;
  const body = jsonBody as { redirect?: boolean; url?: string } | undefined;
  return body?.url ?? "";
}

async function runCodeFlow(auth: Auth, jar: ReturnType<typeof createJar>, clientId: string) {
  const { verifier, challenge } = pkcePair();
  const authRes = await startAuthorize(auth, jar, {
    response_type: "code",
    client_id: clientId,
    redirect_uri: REDIRECT_URI,
    scope: "openid offline_access",
    state: "st1",
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: RESOURCE,
  });
  expect(authRes.status).toBe(302);
  const consentLoc = extractLocationUrl(authRes);
  expect(consentLoc).toContain("/oauth/consent?");
  const oauthQuery = consentLoc.split("?")[1] ?? "";
  const { redirectUri } = await auth.oauth!.acceptConsent({
    headers: jarHeaders(jar),
    oauthQuery,
    accept: true,
  });
  const code = new URL(redirectUri).searchParams.get("code") ?? "";
  expect(code.length).toBeGreaterThan(0);

  const tokenRes = await auth.handle(
    new Request(`${APP_URL}/api/auth/oauth2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
        client_id: clientId,
        redirect_uri: REDIRECT_URI,
        resource: RESOURCE,
      }).toString(),
    }),
  );
  return { tokenRes, oauthQuery };
}

describe("OAuth 2.1 DCR policy", () => {
  it("enforces public client allowlist, redirect URI rules, name sanitization, and zero outbound fetches", async () => {
    const auth = makeOAuthAuth();
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const evil = await registerClient(auth, { client_name: "Evil", redirect_uris: ["http://evil.example/cb"] });
    expect(evil.status).toBe(400);

    const longName = await registerClient(auth, { client_name: "a".repeat(65), redirect_uris: [REDIRECT_URI] });
    expect(longName.status).toBe(400);

    const bidi = await registerClient(auth, {
      client_name: "Bad\u202Ename\u200B",
      redirect_uris: [REDIRECT_URI],
    });
    expect(bidi.status).toBe(201);
    const bidiJson = (await bidi.json()) as { client_name: string; token_endpoint_auth_method: string; application_type: string };
    expect(bidiJson.client_name).toBe("Badname");
    expect(bidiJson.token_endpoint_auth_method).toBe("none");
    expect(bidiJson.application_type).toBe("native");

    const basic = await registerClient(auth, {
      client_name: "Conf",
      redirect_uris: [REDIRECT_URI],
      token_endpoint_auth_method: "client_secret_basic",
    });
    expect(basic.status).toBe(400);

    const creds = await registerClient(auth, {
      client_name: "CC",
      redirect_uris: [REDIRECT_URI],
      grant_types: ["client_credentials"],
    });
    expect(creds.status).toBe(400);

    const jwks = await registerClient(auth, {
      client_name: "Jwks",
      redirect_uris: [REDIRECT_URI],
      jwks_uri: "https://evil.example/jwks.json",
    });
    expect(jwks.status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe("OAuth 2.1 PKCE, JWT claims, refresh rotation, and revocation", () => {
  it("enforces S256 PKCE, issues and verifies consent_id JWTs, and rejects non-access JWTs", async () => {
    const auth = makeOAuthAuth();
    const consentId = ConsentId.parse(newId());
    auth.oauth!.setConsentResolver(async () => consentId);
    const { jar, userId } = await signInUser(auth);

    const reg = await registerClient(auth, { client_name: "Agent", redirect_uris: [REDIRECT_URI] });
    const { client_id: clientId } = (await reg.json()) as { client_id: string };

    const noChallenge = await startAuthorize(auth, jar, {
      response_type: "code",
      client_id: clientId,
      redirect_uri: REDIRECT_URI,
      resource: RESOURCE,
    });
    const noChallengeLoc = noChallenge.status === 302 ? extractLocationUrl(noChallenge) : extractLocationUrl(noChallenge, await noChallenge.json());
    expect(noChallengeLoc).toContain("error=invalid_request");

    const plainChallenge = await startAuthorize(auth, jar, {
      response_type: "code",
      client_id: clientId,
      redirect_uri: REDIRECT_URI,
      code_challenge: pkcePair().challenge,
      code_challenge_method: "plain",
      resource: RESOURCE,
    });
    const plainLoc = plainChallenge.status === 302 ? extractLocationUrl(plainChallenge) : extractLocationUrl(plainChallenge, await plainChallenge.json());
    expect(plainLoc).toContain("error=invalid_request");

    const { tokenRes, oauthQuery } = await runCodeFlow(auth, jar, clientId);
    expect(tokenRes.status).toBe(200);
    const tokens = (await tokenRes.json()) as { access_token: string; refresh_token: string; id_token?: string };

    const decoded = decodeJwt(tokens.access_token);
    expect(decoded.iss).toBe(`${APP_URL}/api/auth`);
    expect(Array.isArray(decoded.aud)).toBe(true);
    expect(decoded.aud).toContain(RESOURCE);
    expect(decoded.azp).toBe(clientId);
    expect(decoded["consent_id"]).toBe(consentId);

    const verified = await auth.oauth!.verifyAccessToken(tokens.access_token);
    expect(verified?.userId).toBe(userId);
    expect(verified?.clientId).toBe(clientId);
    expect(verified?.consentId).toBe(consentId);

    if (tokens.id_token) {
      expect(await auth.oauth!.verifyAccessToken(tokens.id_token)).toBeNull();
    }

    const { privateKey } = crypto.generateKeyPairSync("ed25519");
    const forged = await new SignJWT({ azp: clientId, consent_id: consentId })
      .setProtectedHeader({ alg: "EdDSA", typ: "at+jwt" })
      .setIssuer(`${APP_URL}/api/auth`)
      .setAudience([`${APP_URL}/other`])
      .setSubject(userId)
      .setExpirationTime("5m")
      .sign(privateKey);
    expect(await auth.oauth!.verifyAccessToken(forged)).toBeNull();
    expect(await auth.oauth!.verifyAccessToken("not.a.jwt")).toBeNull();

    const noConsentJwt = await new SignJWT({ azp: clientId })
      .setProtectedHeader({ alg: "EdDSA", typ: "at+jwt" })
      .setIssuer(`${APP_URL}/api/auth`)
      .setAudience([RESOURCE])
      .setSubject(userId)
      .setExpirationTime("5m")
      .sign(privateKey);
    expect(await auth.oauth!.verifyAccessToken(noConsentJwt)).toBeNull();

    // validateQuery checks
    expect(await auth.oauth!.validateQuery(oauthQuery)).not.toBeNull();
    const tamperedClient = new URLSearchParams(oauthQuery);
    tamperedClient.set("client_id", "wrong-client");
    expect(await auth.oauth!.validateQuery(tamperedClient.toString())).toBeNull();
    const wrongPort = new URLSearchParams(oauthQuery);
    wrongPort.set("redirect_uri", "http://127.0.0.1:49999/cb");
    expect(await auth.oauth!.validateQuery(wrongPort.toString())).toBeNull();

    // Second authorization still shows consent (oauthConsent row deleted)
    const secondAuth = await startAuthorize(auth, jar, {
      response_type: "code",
      client_id: clientId,
      redirect_uri: REDIRECT_URI,
      scope: "openid offline_access",
      code_challenge: pkcePair().challenge,
      code_challenge_method: "S256",
      resource: RESOURCE,
    });
    expect(secondAuth.status).toBe(302);
    expect(secondAuth.headers.get("location")).toContain("/oauth/consent?");
  });

  it("handles null consent resolver, refresh rotation/reuse, and revokeTokens", async () => {
    const auth = makeOAuthAuth();
    let activeConsent: ConsentId | null = ConsentId.parse(newId());
    auth.oauth!.setConsentResolver(async () => activeConsent);
    const { jar, userId } = await signInUser(auth);

    const reg = await registerClient(auth, { client_name: "Rotator", redirect_uris: [REDIRECT_URI] });
    const { client_id: clientId } = (await reg.json()) as { client_id: string };

    const { tokenRes } = await runCodeFlow(auth, jar, clientId);
    expect(tokenRes.status).toBe(200);
    const first = (await tokenRes.json()) as { refresh_token: string };

    // Refresh rotates
    const refresh1 = await auth.handle(
      new Request(`${APP_URL}/api/auth/oauth2/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: first.refresh_token,
          client_id: clientId,
          resource: RESOURCE,
        }).toString(),
      }),
    );
    expect(refresh1.status).toBe(200);
    const rotated = (await refresh1.json()) as { refresh_token: string };
    expect(rotated.refresh_token).not.toBe(first.refresh_token);

    // Reusing old refresh token fails and revokes the new one too
    const reuse = await auth.handle(
      new Request(`${APP_URL}/api/auth/oauth2/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: first.refresh_token,
          client_id: clientId,
          resource: RESOURCE,
        }).toString(),
      }),
    );
    expect(reuse.status).toBe(400);
    expect(((await reuse.json()) as { error: string }).error).toBe("invalid_grant");

    const afterReuse = await auth.handle(
      new Request(`${APP_URL}/api/auth/oauth2/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: rotated.refresh_token,
          client_id: clientId,
          resource: RESOURCE,
        }).toString(),
      }),
    );
    expect(afterReuse.status).toBe(400);
    expect(((await afterReuse.json()) as { error: string }).error).toBe("invalid_grant");

    // Resolver returning null (e.g. > 90 days or revoked) returns 400 invalid_grant, not 500
    activeConsent = null;
    const nullResolverRes = await runCodeFlow(auth, jar, clientId);
    expect(nullResolverRes.tokenRes.status).toBe(400);
    expect(((await nullResolverRes.tokenRes.json()) as { error: string }).error).toBe("invalid_grant");

    // revokeTokens kills refresh tokens and unused authorization codes
    activeConsent = ConsentId.parse(newId());
    const flow2 = await runCodeFlow(auth, jar, clientId);
    expect(flow2.tokenRes.status).toBe(200);
    const flow2Tokens = (await flow2.tokenRes.json()) as { refresh_token: string };

    const { verifier, challenge } = pkcePair();
    const authRes3 = await startAuthorize(auth, jar, {
      response_type: "code",
      client_id: clientId,
      redirect_uri: REDIRECT_URI,
      scope: "openid offline_access",
      code_challenge: challenge,
      code_challenge_method: "S256",
      resource: RESOURCE,
    });
    const q3 = extractLocationUrl(authRes3).split("?")[1] ?? "";
    const consent3 = await auth.oauth!.acceptConsent({ headers: jarHeaders(jar), oauthQuery: q3, accept: true });
    const unusedCode = new URL(consent3.redirectUri).searchParams.get("code") ?? "";

    await auth.oauth!.revokeTokens(userId as never, clientId);

    const revokedRefresh = await auth.handle(
      new Request(`${APP_URL}/api/auth/oauth2/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: flow2Tokens.refresh_token,
          client_id: clientId,
          resource: RESOURCE,
        }).toString(),
      }),
    );
    expect(revokedRefresh.status).toBe(400);

    const revokedCode = await auth.handle(
      new Request(`${APP_URL}/api/auth/oauth2/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: unusedCode,
          code_verifier: verifier,
          client_id: clientId,
          redirect_uri: REDIRECT_URI,
          resource: RESOURCE,
        }).toString(),
      }),
    );
    expect(revokedCode.status).toBe(400);
  });
});
