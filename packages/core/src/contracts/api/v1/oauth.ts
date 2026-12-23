import { z } from "zod";

const CLIENT_ID = "dyn_3f9c1a7e5b2d4c60";
const REDIRECT_URI = "https://claude.ai/api/mcp/auth_callback";
const APP_URL = "https://notes.example.com";
const CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
const GRANT_TYPES = ["authorization_code", "refresh_token"] as const;
export const OAUTH_ACCESS_TOKEN_SECONDS = 900;

const GrantType = z.enum(GRANT_TYPES);
const ClientName = z.string().min(1).max(64);

// Unknown metadata (client_uri, logo_uri, scope, software_id, ...) is dropped, not rejected: real MCP clients send it
// (ADR 0010). Only the fields below ever reach the authorization server.
export const OAuthRegisterRequest = z
  .object({
    client_name: ClientName,
    redirect_uris: z.array(z.string().min(1).max(2048)).min(1).max(5),
    token_endpoint_auth_method: z.literal("none").optional(),
    grant_types: z.array(GrantType).min(1).max(2).optional(),
    response_types: z.tuple([z.literal("code")]).optional(),
    application_type: z.enum(["native", "web"]).optional(),
  })
  .meta({
    id: "OAuthRegisterRequest",
    description: "Dynamic client registration (RFC 7591): public clients only; any other metadata field is ignored",
    examples: [{ client_name: "Claude", redirect_uris: [REDIRECT_URI] }],
  });
export type OAuthRegisterRequest = z.infer<typeof OAuthRegisterRequest>;

export const OAuthClientInfo = z
  .object({
    client_id: z.string(),
    client_name: ClientName,
    redirect_uris: z.array(z.string()),
    token_endpoint_auth_method: z.literal("none"),
    grant_types: z.array(GrantType),
    response_types: z.array(z.literal("code")),
    application_type: z.enum(["native", "web"]),
  })
  .meta({
    id: "OAuthClientInfo",
    description: "A registered OAuth client (RFC 7591 response)",
    examples: [
      {
        client_id: CLIENT_ID,
        client_name: "Claude",
        redirect_uris: [REDIRECT_URI],
        token_endpoint_auth_method: "none",
        grant_types: [...GRANT_TYPES],
        response_types: ["code"],
        application_type: "web",
      },
    ],
  });
export type OAuthClientInfo = z.infer<typeof OAuthClientInfo>;

// Better Auth appends signed parameters (exp, sig, ...) to the query it hands on: tolerate them.
export const OAuthAuthorizeQuery = z
  .looseObject({
    response_type: z.literal("code"),
    client_id: z.string().min(1).max(256),
    redirect_uri: z.string().min(1).max(2048),
    scope: z.string().max(512).optional(),
    state: z.string().max(2048).optional(),
    code_challenge: z.string().min(43).max(128),
    code_challenge_method: z.literal("S256"),
    resource: z.string().min(1).max(2048),
  })
  .meta({
    id: "OAuthAuthorizeQuery",
    description: "Authorization request (RFC 6749 + PKCE S256 + RFC 8707 resource); plain PKCE is refused",
    examples: [
      {
        response_type: "code",
        client_id: CLIENT_ID,
        redirect_uri: REDIRECT_URI,
        state: "xyz",
        code_challenge: CHALLENGE,
        code_challenge_method: "S256",
        resource: `${APP_URL}/mcp`,
      },
    ],
  });
export type OAuthAuthorizeQuery = z.infer<typeof OAuthAuthorizeQuery>;

export const OAuthTokenForm = z
  .object({
    grant_type: GrantType,
    code: z.string().max(2048).optional(),
    code_verifier: z.string().min(43).max(128).optional(),
    redirect_uri: z.string().max(2048).optional(),
    client_id: z.string().min(1).max(256),
    refresh_token: z.string().max(4096).optional(),
    resource: z.string().min(1).max(2048),
  })
  .meta({
    id: "OAuthTokenForm",
    description: "Token request, form-encoded: exchange an authorization code or rotate a refresh token",
    examples: [
      {
        grant_type: "authorization_code",
        code: "abc",
        code_verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk",
        redirect_uri: REDIRECT_URI,
        client_id: CLIENT_ID,
        resource: `${APP_URL}/mcp`,
      },
    ],
  });
export type OAuthTokenForm = z.infer<typeof OAuthTokenForm>;

export const OAuthTokenResponse = z
  .object({
    access_token: z.string(),
    token_type: z.literal("Bearer"),
    expires_in: z.number().int().positive(),
    refresh_token: z.string(),
    scope: z.string(),
    id_token: z.string().optional(),
  })
  .meta({
    id: "OAuthTokenResponse",
    description: "Issued tokens: a short-lived JWT access token (900 s) and a rotating refresh token",
    examples: [
      {
        access_token: "eyJhbGciOiJFZERTQSJ9.e30.sig",
        token_type: "Bearer",
        expires_in: OAUTH_ACCESS_TOKEN_SECONDS,
        refresh_token: "rt_abc",
        scope: "",
      },
    ],
  });
export type OAuthTokenResponse = z.infer<typeof OAuthTokenResponse>;

export const OAuthErrorBody = z
  .object({ error: z.string().min(1), error_description: z.string().optional() })
  .meta({
    id: "OAuthErrorBody",
    description: "OAuth error body (RFC 6749 section 5.2): not the `ApiError` envelope",
    examples: [{ error: "invalid_grant", error_description: "authorization code expired" }],
  });
export type OAuthErrorBody = z.infer<typeof OAuthErrorBody>;

export const OAuthProtectedResourceMetadata = z
  .looseObject({
    resource: z.string(),
    authorization_servers: z.array(z.string()).min(1),
    bearer_methods_supported: z.array(z.string()),
  })
  .meta({
    id: "OAuthProtectedResourceMetadata",
    description: "Protected resource metadata (RFC 9728) for the MCP endpoint",
    examples: [
      {
        resource: `${APP_URL}/mcp`,
        authorization_servers: [`${APP_URL}/api/auth`],
        bearer_methods_supported: ["header"],
      },
    ],
  });
export type OAuthProtectedResourceMetadata = z.infer<typeof OAuthProtectedResourceMetadata>;

export const OAuthServerMetadata = z
  .looseObject({
    issuer: z.string(),
    authorization_endpoint: z.string(),
    token_endpoint: z.string(),
    registration_endpoint: z.string(),
    response_types_supported: z.array(z.string()),
    grant_types_supported: z.array(z.string()),
    code_challenge_methods_supported: z.array(z.string()),
    token_endpoint_auth_methods_supported: z.array(z.string()),
  })
  .meta({
    id: "OAuthServerMetadata",
    description: "Authorization server metadata (RFC 8414): S256 PKCE, public clients, dynamic registration",
    examples: [
      {
        issuer: `${APP_URL}/api/auth`,
        authorization_endpoint: `${APP_URL}/api/auth/oauth2/authorize`,
        token_endpoint: `${APP_URL}/api/auth/oauth2/token`,
        registration_endpoint: `${APP_URL}/api/auth/oauth2/register`,
        response_types_supported: ["code"],
        grant_types_supported: [...GRANT_TYPES],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none"],
      },
    ],
  });
export type OAuthServerMetadata = z.infer<typeof OAuthServerMetadata>;
