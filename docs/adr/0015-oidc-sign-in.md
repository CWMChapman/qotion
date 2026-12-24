# 0015: Sign-in at the operator's own OpenID Connect provider

- **Status:** Accepted
- **Date:** 2026-12-24
- **Deciders:** Maintainer of this fork
- **Supersedes:** none (amends 0003 §3, "Google OIDC only")
- **Affects contracts:** REST (`POST /api/v1/accounts/oidc`, `GET /api/auth/callback/oidc`, `capabilities.oidc` in the metadata)

## Context

0003 allows Google sign-in only. A self-hosted server then depends on a Google Cloud project, and everyone who uses it on
a Google account. Many people who self-host already run a login server (Pocket ID, Authelia, Authentik, Keycloak).

## Decision

- **One provider, by configuration.** `OIDC_ISSUER`, `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET` turn it on; `OIDC_NAME` is
  what the button calls it. It works beside Google or instead of it.
- **Better Auth's `genericOAuth` plugin** does the protocol: authorization code, PKCE, and an ID token checked for
  signature, issuer, audience and nonce against the provider's published keys. No new dependency.
- **Email/password stays off.** We still store no passwords.
- **A person is the provider's `sub`, never their email.** Account linking stays off, so an email that already belongs to
  an account is refused. Otherwise whoever runs or tricks one provider could open accounts made with another.
- **The provider must say the email is verified** (`email_verified: true`) before a new account is made, as with Google:
  invitations and `SIGNUP_MODE` trust the address.
- The issuer must be https in production. `oidc` is the stored provider id, so it never changes.

## Consequences

- Additive: older clients ignore `capabilities.oidc`; no migration, as accounts already carry a provider id.
- A person who signed up with Google cannot move that account to the new provider.
- Changing `OIDC_ISSUER` to another provider changes every `sub`: people would get a refusal, not their old account.
- Enforced by `identity/oidc.test.ts`, which runs whole sign-ins against a fake provider, forged tokens included.

## Alternatives considered

- **Passwords or magic links:** we would own resets, breach checks and mail delivery. Rejected, as in 0003.
- **Trusting headers from a reverse proxy:** one wrong proxy setting makes every request an administrator. Rejected.
- **Several providers:** no one has needed it yet, and each needs a permanent id of its own.
