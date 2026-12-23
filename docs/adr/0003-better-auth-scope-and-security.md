# 0003: Better Auth handles identity, sessions and MCP OAuth only — and its security posture

- **Status:** Accepted
- **Date:** 2026-12-09
- **Deciders:** Maintainer
- **Supersedes:** none
- **Affects contracts:** DB schema (`identity` tables), REST (`/api/auth/*`, `/oauth2/*`), MCP (OAuth metadata)

## Context

- The original design notes: Google OIDC sign-in (`openid email profile`), multi-session so several
  accounts are signed in at once (R6), and `@better-auth/oauth-provider` + `@better-auth/mcp` (+ `jwt()`)
  so our server is the OAuth server MCP clients sign in through (R10). Better Auth 1.7 removed the old
  `oidcProvider` plugin.
- ADR-0001: Better Auth owns **identity only**; tenancy, members, teams and invitations are ours, and
  the organization plugin is not used.
- Test-auth exists only in dev/test behind five locks: the
  prod bundle's `define` must be the only path to `false`, while dev/test must not throw.
- The Origin and cookie rules are the cross-cutting security rules for the auth surface; `SIGNUP_MODE`
  and the MCP token audience check bound the same code.
- `/u/:n` selects a device session by index and a user id pins it; the error codes
  and client re-resolve are frozen in ADR-0007.

## Decision

1. **Scope:** the `identity` module owns core `user`, `session`, `account`, `verification`; the
   multi-session plugin; `@better-auth/oauth-provider` + `@better-auth/mcp` (+ `jwt()`) and their
   tables (`oauthClient`, `oauthAccessToken`, `oauthRefreshToken`, `oauthConsent`,
   `oauthClientAssertion`, `oauthResource`, `oauthClientResource`). Endpoints `/api/auth/*` and
   `/oauth2/*`. **No organization plugin** (ADR-0001).
2. **Plugins:** multi-session on; oauth-provider, mcp and jwt configured early but **OAuth endpoints
   stay off until the MCP surface ships** — the route-list test asserts no `/oauth2/*`, no dynamic client
   registration and no `.well-known/oauth-*` route before the MCP surface mounts them.
3. **Sign-in:** Google OIDC only. **Email/password is never enabled**; account linking off; device
   sessions capped (≤ 5). `SIGNUP_MODE` = `open` | `invite-only` | `domain:<list>` (default `open`),
   enforced at sign-up; `invite-only` refuses a new user without an invite.
4. **Test-auth — five locks, all required:**
   1. `TEST_AUTH=1` and `NODE_ENV ∈ {development, test}` (allowlist; unset/`staging` fails closed);
   2. server bound to loopback (`HOST` is `127.0.0.1`/`::1`) and `APP_URL` host is `localhost`/
      `127.0.0.1`, else a boot error;
   3. compiled in: the prod bundle sets `define: { __TN_TEST_ROUTES__: "false" }`, so esbuild removes
      the branch and its dynamic import; the prod image holds `dist/` only (no `src/`, no dev deps);
   4. email ends in `@test.local`, and no Better Auth `account` row with provider `google` exists for
      that email;
   5. sessions are minted through Better Auth's internal adapter — email/password is never enabled.
5. **Test-auth wiring:** `__TN_TEST_ROUTES__` is read via `typeof`; dev and the test
   harness set `globalThis.__TN_TEST_ROUTES__ = true` before `app.ts` loads, so Node type stripping
   never throws; the prod `define` remains the only path to `false`; the `dist/` marker check
   (`tn-test-auth` absent) stays the guard.
6. **Cookies:** `HttpOnly`, `SameSite=Lax`, `Secure` and the `__Host-` prefix in production;
   trusted origins = `APP_URL`. The real cookie name is set with the auth wiring and the OpenAPI security scheme
   snapshot updated then.
7. **Origin:** `/ws` and `/collab` upgrades and non-GET `/api/v1/**` + `/api/test/**` require
   `Origin == APP_URL`; non-GET REST also requires `X-TN-Account` and a JSON content type.
   `/api/auth/**` relies on Better Auth trusted origins; `/oauth2/**` and `/mcp` use the MCP token audience and Origin rules (ADR-0009).
8. **Account index + user pin (ADR-0007):** REST sends `X-TN-Account` and
   `X-TN-User`; `/ws` and `/collab` send `?account=&user=`. Missing pin → `400 ACCOUNT_REQUIRED`;
   no session at index n → `401 ACCOUNT_NOT_SIGNED_IN`; a different user → `409 ACCOUNT_MISMATCH`
   (409, not 401, so the client re-resolves instead of signing out).
9. **Schema and ids:** Better Auth's schema is generated into `modules/identity/tables.ts` and applied
   by our drizzle-kit chain (ADR-0002), never at runtime; user ids come from our `newId`
   (`generateId`).
10. **MCP:** the workspace grant is ours (ADR-0001 §5); the consent page writes
    `mcp_grants`, and `requireMcpAuth` claims are re-checked against live membership on every tool
    call. `/api/v1`, `/ws` and `/collab` accept session cookies only, never MCP bearer tokens.

## Consequences

- Identity churn (plugin renames, table changes, CVEs) stays behind the `Auth` port; tenancy tables
  are ours and do not move when Better Auth does.
- OAuth-provider behaviour is unproven until the MCP spike; the route-list test keeps unproven
  endpoints unmounted rather than silently exposed.
- Test-auth cannot mint real users in prod (branch removed) or from a LAN-reachable dev box (lock 2).
- Better Auth majors still need their own PR and migration (SKILL §4).
- Enforced by: env refusal table, prod-config route list, `dist/` marker test, non-`@test.local` and
  Google-linked email refusal, cookie attribute test in prod config, foreign-Origin 403, account-pin
  tests.

## Alternatives considered

- **Better Auth organization plugin for tenancy:** rejected in ADR-0001 (team visibility/roles,
  any-account invites, page-level sharing, `withWrite` activity/events).
- **Auth.js:** thinner, no OAuth provider or multi-session; we would build the MCP OAuth server.
- **Keycloak / Zitadel:** complete, but another service to run, against the one-image goal (R1).
- **Clerk / WorkOS:** hosted, so they break "host anywhere" (R1).
- **Runtime env check instead of the prod `define`:** would keep test routes reachable in a
  misconfigured production build; rejected in favour of compile-time removal.
