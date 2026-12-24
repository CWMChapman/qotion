import { genericOAuth } from "better-auth/plugins";
import type { OidcConfig } from "../../env.ts";

/**
 * The operator's own OpenID Connect provider as Better Auth's `oidc` social provider: authorization code with PKCE, and
 * an ID token whose signature, issuer, audience and nonce are checked against the provider's published keys. A provider
 * that is down when the server starts is looked up again at the next sign-in.
 *
 * Accounts are found by the provider's `sub`, never by email: account linking is off (ADR 0003), so an email that
 * already belongs to a Google account is refused here instead of opening that account.
 */
export function oidcPlugin(config: OidcConfig) {
  return genericOAuth({
    config: [
      {
        providerId: "oidc",
        name: config.name,
        discoveryUrl: `${config.issuer}/.well-known/openid-configuration`,
        clientId: config.clientId,
        clientSecret: config.clientSecret,
        scopes: ["openid", "email", "profile"],
        pkce: true,
        requireIdTokenVerification: true,
        // Some providers send no `name`; an empty one would show as a blank person everywhere.
        mapProfileToUser: (profile) => ({ name: displayName(profile) }),
      },
    ],
  });
}

function displayName(profile: Record<string, unknown>): string {
  const given = [profile["name"], profile["preferred_username"], profile["email"]];
  return given.find((value): value is string => typeof value === "string" && value.trim() !== "")?.trim() ?? "";
}
