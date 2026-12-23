# 0010: Dynamic client registration ignores metadata it does not use

- **Status:** Accepted
- **Date:** 2026-12-11
- **Deciders:** project owner
- **Supersedes:** 0009 (only §2, "DCR allowlist": how unknown and forbidden metadata fields are handled)
- **Affects contracts:** REST (`POST /api/auth/oauth2/register` request body: accepts more)

## Context

ADR 0009 made `POST /api/auth/oauth2/register` reject any metadata field outside a short list, and name some
(`client_uri`, `logo_uri`, `jwks_uri`, ...) as forbidden, so a client cannot show a misleading website or logo on
the consent screen. Real MCP clients send such fields on every registration and cannot turn them off:

- `mcp-remote` (used by Claude Desktop, and inside our Claude Desktop extension) always sends `client_uri`, `scope`,
  `software_id` and `software_version`.
- opencode's registration was rejected the same way.

Both failed with `400 VALIDATION_FAILED`, so neither could connect. RFC 7591 §2 lets an authorization server ignore
or replace client metadata it does not support.

## Decision

- The register route's request schema (`OAuthRegisterRequest`) drops every field except `client_name`,
  `redirect_uris`, `token_endpoint_auth_method`, `grant_types`, `response_types` and `application_type`, instead of
  rejecting the request. Dropped fields never reach Better Auth, are never stored, and are never shown.
- Everything else in ADR 0009 §2 still holds and is still enforced: public clients only
  (`token_endpoint_auth_method` absent or `none`), grant types limited to `authorization_code` and `refresh_token`,
  `response_types: ["code"]`, `redirect_uris` https or loopback http without `*` or `#`, and `client_name`
  stripped of control/bidi characters and limited to 1..64 characters.
- `dcrBeforeHook` keeps rejecting the forbidden fields as a second line of defence for any caller that reaches
  Better Auth without the route schema.

## Consequences

- MCP clients that send extra metadata (mcp-remote, opencode, likely others) can register and connect.
- The consent screen still shows only `client_name`; dropping `client_uri` and `logo_uri` keeps the anti-phishing
  goal of ADR 0009.
- Contract change is additive (more requests accepted). Enforced by `oauth-routes.test.ts`, which registers with
  mcp-remote's captured body, and by the OpenAPI snapshot.

## Alternatives considered

- Keep rejecting and ship our own stdio bridge that sends only allowed fields: more code to own, and other clients
  (opencode) would stay broken.
- Accept and store `client_uri`/`logo_uri`: brings back the consent-screen phishing risk ADR 0009 removed.
