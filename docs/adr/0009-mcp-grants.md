# 0009: MCP OAuth 2.1, Workspace Grants, and API Tokens

- **Status:** Accepted; §2 (DCR allowlist) partly superseded by 0010
- **Date:** 2026-12-09
- **Deciders:** team-notes v1 build
- **Supersedes:** none
- **Affects contracts:** DB schema (`mcp_grants`, `api_tokens`), REST (`/api/auth/oauth2/{register,authorize,token}`, `/.well-known/oauth-*`, `/api/v1/oauth/*`, `/api/v1/me/mcp-grants`, `/api/v1/workspaces/:id/api-tokens`), MCP (`/mcp`)

## Context

Agents (Claude Code, Cursor, headless clients) need authenticated access to `APP_URL/mcp` scoped to user-chosen workspaces, while keeping Better Auth strictly limited to identity, sessions, and OAuth 2.1 protocol mechanics (`docs/adr/0001-own-tenancy-better-auth-identity-only.md`, the original design notes).

Our MCP spike verified `@better-auth/mcp` 1.7.29 + `better-auth` 1.7.29 against Postgres and settled the open questions from ADR-0001:

1. **No organization plugin needed:** `mcp()` works with `[multiSession(), jwt(), mcp()]` alone. Never mount `oauthProvider()` alongside `mcp()` (both register `/oauth2/*` and conflict).
2. **`consent_id` claim via extension:** `customAccessTokenClaims` does not receive `client_id`. Using `extensions: [{ claims: { accessToken } }]` provides `{ user, client }` on both authorization code exchange and refresh, returning `{ consent_id }` or throwing `APIError("BAD_REQUEST", { error: "invalid_grant" })`.
3. **Forced consent:** Better Auth has no option to disable remembered consent. Deleting `oauthConsent` rows for `(userId, clientId)` after `oauth2Consent` succeeds (and during token revocation) ensures the consent page is always shown while preserving `prompt=none` semantics.
4. **DCR defaults:** Better Auth defaults omitted `token_endpoint_auth_method` to a confidential client with a secret, and `application_type` to `web`. Setting `clientRegistrationDefaultApplicationType: "infer"` plus a `createAuthMiddleware` `hooks.before` on `/oauth2/register` enforces public clients only.
5. **Refresh token reuse:** `mcp()` defaults `refreshTokenReuseInterval` to 30 s; setting `refreshTokenReuseInterval: 0` enforces immediate reuse detection and chain revocation.
6. **Resource & exact redirect:** `validateQuery` must require `resource === APP_URL/mcp` (otherwise Better Auth issues opaque tokens) and exact-match `redirect_uri` against registered URIs (Better Auth floats loopback ports).

## Decision

1. **Workspace grants (`mcp_grants`):**
   - Each consent submission creates one `mcp_grants` row per selected workspace sharing a single `consent_id` (`id, consent_id, workspace_id, user_id, client_id, created_at, revoked_at`).
   - `consentReferenceId` is not used in v1; the active `consent_id` is resolved from `(user_id, client_id)` on every token issuance and refresh.
   - **Consent supersede order:** `createConsent` runs: (a) `validateQuery` (no writes); (b) verify live membership + `workspace.manage_grants` on every selected workspace; (c) `revokeTokens(userId, clientId)`; (d) single DB transaction revoking prior active grants for `(userId, clientId)` and inserting new `mcp_grants` rows; (e) `revokeTokens(userId, clientId)` again to close any refresh race; (f) `acceptConsent` (with compensating revocation of the new `consent_id` if it throws).
   - **Exemption from `withWrite`:** Grant creates/revokes and `api_tokens.touchLastUsed` are auth/bookkeeping records, exempt from `withWrite` (no `activity` rows, no `/ws` bus events). Grant rows carry their own `created_at`, `revoked_at`, and `consent_id` audit trail.

2. **DCR allowlist:**
   - Enforced in `dcrBeforeHook` (`hooks.before` on `/oauth2/register`): `token_endpoint_auth_method` must be omitted or `"none"` (forced to `"none"`); `grant_types` subset of `["authorization_code", "refresh_token"]` (default both); `response_types: ["code"]`; `client_name` stripped of control/bidi/zero-width characters and checked to 1..64 chars; URI/metadata fields (`jwks_uri`, `jwks`, `sector_identifier_uri`, `logo_uri`, `client_uri`, `policy_uri`, `tos_uri`, `initiate_login_uri`, `request_uris`) rejected; `redirect_uris` must be `https:` or loopback `http:` (`127.0.0.1`, `localhost`, `[::1]`) with no `*` or `#`. Custom schemes (e.g. `cursor://`) are not allowed in v1.

3. **Token verification & per-call authorization:**
   - Access tokens are `EdDSA` JWTs (`typ: "at+jwt"`, TTL 900 s) verified in-process via `jose` `createLocalJWKSet(await auth.api.getJwks())`, checking `iss === APP_URL/api/auth`, `aud` array containing `APP_URL/mcp`, `exp`, `sub`, `azp`, and `consent_id`.
   - Every `/mcp` tool call re-checks the token's grant row (`consent_id`, `user_id`, `client_id`), live workspace membership (`created_at >= memberSince`), and `can(actor, action, facts)`.

4. **Explicit OAuth HTTP surface & per-route Origin opt-out:**
   - `http/oauth-routes.ts` mounts only `POST /api/auth/oauth2/register`, `GET /api/auth/oauth2/authorize`, and `POST /api/auth/oauth2/token`, dropping `Cookie` and `Authorization` on `register` and `token`. All other `/api/auth/*` paths (including `oauth2/consent`, `jwks`, `introspect`, `revoke`, `userinfo`, `token`) remain 404.
   - `register` and `token` set `config.allowMissingOrigin: true` (absent `Origin` allowed for CLI/MCP clients; foreign `Origin` still rejected with 403 `ORIGIN_REJECTED`); `token` sets `config.allowContentTypes: ["application/x-www-form-urlencoded"]`.

## Consequences

- **Easier:** Standard MCP clients discover `/mcp` and complete OAuth 2.1 + PKCE without custom client code; Better Auth stays isolated behind `infra/auth/port.ts`.
- **Harder:** Removing remembered consent requires deleting `oauthConsent` rows after each consent; custom-scheme native clients would need an explicit scheme allowlist update in `oauth.ts`.
- **Enforced by:** `oauth.test.ts` (DCR policy, PKCE, JWT claims, 90-day cap, refresh rotation/reuse, `revokeTokens`), `oauth-routes.test.ts` & `oauth-well-known.test.ts` (route allowlist, 404s on unmounted endpoints), and `apps/server/src/app.routes.test.ts`.

### Residual Risks

- **Prompt injection:** Agents may act on hostile page content. Mitigated by `UNTRUSTED_NOTICE` in tool descriptions and outputs, per-call grant checks, user-selected workspaces, and stripping external images from agent-written Markdown.
- **Exfiltration via agent-written links:** Agents can write `https:` links into pages; mitigated by workspace scoping and user attribution (`"<user> via <client>"`).
- **Member display names (`list_users`):** Exposes workspace member display names (no emails or roles).
- **Non-revocable short-lived JWTs:** Access tokens live up to 900 s and cannot be individually revoked; mitigated by re-checking `mcp_grants` and live membership on every tool call.
- **Refresh lifetime:** Better Auth's refresh expiry is sliding; our 90-day absolute cap is enforced in `activeConsentId` / the consent claim resolver.
- **Sign-out vs MCP connections:** `offline_access` refresh tokens outlive browser sign-out; users revoke connections explicitly in Settings → Connections.
- **User deletion:** v1 has no account deletion (`ON DELETE RESTRICT` on `mcp_grants.user_id` and `api_tokens.user_id`); a future deletion flow must revoke grants, tokens, and Better Auth tokens first.

## Alternatives Considered

- **`oauthProvider()` + `mcp()` together:** Rejected; causes duplicate route registration conflicts in Better Auth.
- **`customAccessTokenClaims`:** Rejected; does not receive `client_id`, making `(userId, clientId)` consent lookup impossible.
- **`hooks.before` injecting `prompt=consent`:** Rejected; loops on `/oauth2/consent` internal authorize calls and breaks `prompt=none`.
- **Global Origin opt-out on `/api/auth/*`:** Rejected; weakens CSRF protection on browser-facing routes.
