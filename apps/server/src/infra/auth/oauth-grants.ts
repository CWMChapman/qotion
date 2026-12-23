import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { ConsentId, UserId } from "@tn/core/contracts";
import { and, eq, inArray, like } from "drizzle-orm";
import { createLocalJWKSet, errors as joseErrors, jwtVerify, type JSONWebKeySet } from "jose";
import { z } from "zod";
import type { Db } from "../../db/client.ts";
import {
  oauthAccessToken,
  oauthClient,
  oauthConsent,
  oauthRefreshToken,
  verification,
} from "../../modules/identity/tables.ts";
import type { OAuthAccessTokenClaims, OAuthValidatedQuery } from "./port.ts";

// Access-token verification and the consent/grant reads and writes behind `createOAuthOps`.

const AuthCodeValueSchema = z.object({
  type: z.literal("authorization_code"),
  userId: z.string(),
  query: z.object({ client_id: z.string() }),
});
const ConsentRedirectSchema = z.object({ redirect: z.boolean(), url: z.string() });

export interface OAuthBackend {
  getJwks(): Promise<JSONWebKeySet>;
  oauth2Consent(input: { headers: Headers; body: { accept: boolean; oauth_query: string } }): Promise<unknown>;
  getSessionUserId(headers: Headers): Promise<string | null>;
  authServerMetadata(request: Request): Promise<Record<string, unknown>>;
}

export interface OAuthOpsDeps {
  db: Pick<Db, "orm">;
  appUrl: string;
  secret: string;
  backend: OAuthBackend;
}

export function makeVerifyAccessToken(deps: OAuthOpsDeps) {
  let cachedJwks: ReturnType<typeof createLocalJWKSet> | null = null;

  async function verifyWithJwks(token: string, forceRefresh: boolean) {
    if (cachedJwks === null || forceRefresh) {
      cachedJwks = createLocalJWKSet(await deps.backend.getJwks());
    }
    return jwtVerify(token, cachedJwks, {
      issuer: `${deps.appUrl}/api/auth`,
      audience: `${deps.appUrl}/mcp`,
      algorithms: ["EdDSA"],
      typ: "at+jwt",
    });
  }

  return async function verifyAccessToken(token: string): Promise<OAuthAccessTokenClaims | null> {
    try {
      let verified;
      try {
        verified = await verifyWithJwks(token, false);
      } catch (err) {
        if (!(err instanceof joseErrors.JWKSNoMatchingKey)) return null;
        verified = await verifyWithJwks(token, true);
      }
      const { payload } = verified;
      if (!Array.isArray(payload.aud) || !payload.aud.includes(`${deps.appUrl}/mcp`)) return null;
      if (typeof payload.azp !== "string" || payload.azp.length === 0) return null;
      if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp)) return null;
      const userId = UserId.safeParse(payload.sub);
      const consentId = ConsentId.safeParse(payload["consent_id"]);
      if (!userId.success || !consentId.success) return null;
      return {
        userId: userId.data,
        clientId: payload.azp,
        consentId: consentId.data,
        expiresAt: new Date(payload.exp * 1000),
      };
    } catch {
      return null;
    }
  };
}

async function parseAndCheckQuery(
  oauthQuery: string,
  appUrl: string,
  secret: string,
): Promise<{ clientId: string; redirectUri: string } | null> {
  if (oauthQuery.length === 0 || oauthQuery.length > 4096) return null;
  if (!(await verifyOAuthQueryParams(oauthQuery, secret))) return null;
  const params = new URLSearchParams(oauthQuery);
  const clientId = params.get("client_id");
  const redirectUri = params.get("redirect_uri");
  const challenge = params.get("code_challenge");
  if (!clientId || !redirectUri || !challenge) return null;
  if (params.get("code_challenge_method") !== "S256") return null;
  if (params.get("resource") !== `${appUrl}/mcp`) return null;
  return { clientId, redirectUri };
}

export async function validateQueryImpl(deps: OAuthOpsDeps, oauthQuery: string): Promise<OAuthValidatedQuery | null> {
  const checked = await parseAndCheckQuery(oauthQuery, deps.appUrl, deps.secret);
  if (checked === null) return null;
  const rows = await deps.db.orm
    .select({ name: oauthClient.name, redirectUris: oauthClient.redirectUris, disabled: oauthClient.disabled })
    .from(oauthClient)
    .where(eq(oauthClient.clientId, checked.clientId))
    .limit(1);
  const client = rows[0];
  if (client === undefined || client.disabled === true) return null;
  if (!client.redirectUris.includes(checked.redirectUri)) return null;
  return { clientId: checked.clientId, clientName: client.name ?? checked.clientId, redirectUri: checked.redirectUri };
}

export async function acceptConsentImpl(
  deps: OAuthOpsDeps,
  input: { headers: Headers; oauthQuery: string; accept: boolean },
): Promise<{ redirectUri: string }> {
  const raw = await deps.backend.oauth2Consent({
    headers: input.headers,
    body: { accept: input.accept, oauth_query: input.oauthQuery },
  });
  const parsed = ConsentRedirectSchema.parse(raw);
  const clientId = new URLSearchParams(input.oauthQuery).get("client_id");
  if (input.accept && clientId !== null && clientId.length > 0) {
    const userId = await deps.backend.getSessionUserId(input.headers);
    if (userId !== null) {
      await deps.db.orm
        .delete(oauthConsent)
        .where(and(eq(oauthConsent.userId, userId), eq(oauthConsent.clientId, clientId)));
    }
  }
  return { redirectUri: parsed.url };
}

export async function revokeTokensImpl(db: Pick<Db, "orm">, userId: UserId, clientId: string): Promise<void> {
  await db.orm.delete(oauthRefreshToken).where(and(eq(oauthRefreshToken.userId, userId), eq(oauthRefreshToken.clientId, clientId)));
  await db.orm.delete(oauthAccessToken).where(and(eq(oauthAccessToken.userId, userId), eq(oauthAccessToken.clientId, clientId)));
  await db.orm.delete(oauthConsent).where(and(eq(oauthConsent.userId, userId), eq(oauthConsent.clientId, clientId)));
  const codeRows = await db.orm
    .select({ id: verification.id, value: verification.value })
    .from(verification)
    .where(like(verification.value, '%"authorization_code"%'));
  const matchingIds: string[] = [];
  for (const row of codeRows) {
    try {
      const parsed = AuthCodeValueSchema.safeParse(JSON.parse(row.value));
      if (parsed.success && parsed.data.userId === userId && parsed.data.query.client_id === clientId) matchingIds.push(row.id);
    } catch {
      // Non-JSON verification row; ignore.
    }
  }
  if (matchingIds.length > 0) await db.orm.delete(verification).where(inArray(verification.id, matchingIds));
}

export async function clientNamesImpl(db: Pick<Db, "orm">, clientIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (clientIds.length === 0) return out;
  const rows = await db.orm
    .select({ clientId: oauthClient.clientId, name: oauthClient.name })
    .from(oauthClient)
    .where(inArray(oauthClient.clientId, clientIds));
  for (const row of rows) out.set(row.clientId, row.name ?? row.clientId);
  return out;
}
