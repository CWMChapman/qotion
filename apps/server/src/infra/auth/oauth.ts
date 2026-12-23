import { oauthProviderAuthServerMetadata } from "@better-auth/oauth-provider";
import { UserId } from "@tn/core/contracts";
import { APIError } from "better-auth/api";
import { z } from "zod";
import {
  acceptConsentImpl, clientNamesImpl, makeVerifyAccessToken, revokeTokensImpl, validateQueryImpl,
  type OAuthOpsDeps,
} from "./oauth-grants.ts";
import type { AuthOAuth, ConsentResolver } from "./port.ts";

export { dcrBeforeHook } from "./oauth-dcr.ts";
export type { OAuthBackend, OAuthOpsDeps } from "./oauth-grants.ts";

const RawObjectSchema = z.record(z.string(), z.unknown());

export function createOAuthOps(deps: OAuthOpsDeps): AuthOAuth & { resolveConsentClaim: ConsentResolver } {
  let resolver: ConsentResolver | null = null;
  const verifyAccessToken = makeVerifyAccessToken(deps);

  return {
    validateQuery: (q) => validateQueryImpl(deps, q),
    acceptConsent: (input) => acceptConsentImpl(deps, input),
    revokeTokens: (userId, clientId) => revokeTokensImpl(deps.db, userId, clientId),
    async activeSessionUserId(headers) {
      const id = UserId.safeParse(await deps.backend.getSessionUserId(headers));
      return id.success ? id.data : null;
    },
    clientNames: (clientIds) => clientNamesImpl(deps.db, clientIds),
    verifyAccessToken,
    setConsentResolver(fn) {
      resolver = fn;
    },
    authServerMetadata: (request) => deps.backend.authServerMetadata(request),
    async resolveConsentClaim(userId, clientId) {
      if (resolver === null) {
        throw new APIError("BAD_REQUEST", { error: "invalid_grant", error_description: "consent resolver not configured" });
      }
      const consentId = await resolver(userId, clientId);
      if (consentId === null) {
        throw new APIError("BAD_REQUEST", { error: "invalid_grant", error_description: "consent revoked" });
      }
      return consentId;
    },
  };
}

export function buildOAuthMetadataFetcher(
  ba: Parameters<typeof oauthProviderAuthServerMetadata>[0],
): (request: Request) => Promise<Record<string, unknown>> {
  const handler = oauthProviderAuthServerMetadata(ba);
  return async (request: Request) => {
    const res = await handler(request);
    return RawObjectSchema.parse(await res.json());
  };
}
