import { OAuthProtectedResourceMetadata, OAuthServerMetadata } from "@tn/core/contracts";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { AppError } from "../errors.ts";
import type { Auth } from "../infra/auth/port.ts";
import { routeSchema } from "./route-doc.ts";

export interface OAuthWellKnownOptions {
  auth: Auth;
  appUrl: string;
}

const EXAMPLE_APP_URL = "https://notes.example.com";
const PROTECTED_RESOURCE_EXAMPLE = {
  resource: `${EXAMPLE_APP_URL}/mcp`,
  authorization_servers: [`${EXAMPLE_APP_URL}/api/auth`],
  bearer_methods_supported: ["header"],
};
const AUTH_SERVER_EXAMPLE = {
  issuer: `${EXAMPLE_APP_URL}/api/auth`,
  authorization_endpoint: `${EXAMPLE_APP_URL}/api/auth/oauth2/authorize`,
  token_endpoint: `${EXAMPLE_APP_URL}/api/auth/oauth2/token`,
  registration_endpoint: `${EXAMPLE_APP_URL}/api/auth/oauth2/register`,
  response_types_supported: ["code"],
  grant_types_supported: ["authorization_code", "refresh_token"],
  code_challenge_methods_supported: ["S256"],
  token_endpoint_auth_methods_supported: ["none"],
};

const HIDDEN_AS_ENDPOINTS = new Set([
  "jwks_uri",
  "introspection_endpoint",
  "revocation_endpoint",
  "userinfo_endpoint",
  "end_session_endpoint",
]);

const RawProtectedResource = z.object({
  resource: z.string(),
  authorization_servers: z.array(z.string()),
  bearer_methods_supported: z.array(z.string()),
});

function protectedResourceSchema(operationId: string, summary: string) {
  return routeSchema({
    operationId,
    summary,
    description: "RFC 9728 protected resource metadata advertising the MCP resource and authorization server.",
    tags: ["oauth"],
    auth: "public",
    method: "GET",
    response: {
      status: 200,
      schema: OAuthProtectedResourceMetadata,
      description: "Protected resource metadata",
      example: PROTECTED_RESOURCE_EXAMPLE,
    },
    errors: [],
  });
}

function authServerSchema(operationId: string, summary: string) {
  return routeSchema({
    operationId,
    summary,
    description: "RFC 8414 authorization server metadata for MCP OAuth 2.1 clients (PKCE S256, public DCR).",
    tags: ["oauth"],
    auth: "public",
    method: "GET",
    response: {
      status: 200,
      schema: OAuthServerMetadata,
      description: "Authorization server metadata",
      example: AUTH_SERVER_EXAMPLE,
    },
    errors: [],
  });
}

const PROTECTED_RESOURCE_SCHEMA = protectedResourceSchema(
  "oauthProtectedResource",
  "OAuth protected resource metadata",
);
const PROTECTED_RESOURCE_MCP_SCHEMA = protectedResourceSchema(
  "oauthProtectedResourceMcp",
  "OAuth protected resource metadata for /mcp",
);
const AUTH_SERVER_SCHEMA = authServerSchema(
  "oauthAuthorizationServer",
  "OAuth authorization server metadata",
);
const AUTH_SERVER_ISSUER_SCHEMA = authServerSchema(
  "oauthAuthorizationServerIssuerPath",
  "OAuth authorization server metadata (issuer path)",
);

function stripHiddenAsFields(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!HIDDEN_AS_ENDPOINTS.has(k)) out[k] = v;
  }
  return out;
}

export const oauthWellKnownPlugin: FastifyPluginAsync<OAuthWellKnownOptions> = async (app, opts) => {
  async function handleProtectedResource(url: string) {
    const res = await opts.auth.handle(new Request(new URL(url, opts.appUrl).toString(), { method: "GET" }));
    if (!res.ok) throw new AppError("NOT_FOUND");
    const parsed = RawProtectedResource.parse(await res.json());
    return {
      resource: parsed.resource,
      authorization_servers: parsed.authorization_servers,
      bearer_methods_supported: parsed.bearer_methods_supported,
    };
  }

  async function handleAuthServer(url: string) {
    if (opts.auth.oauth === undefined) throw new AppError("NOT_FOUND");
    const raw = await opts.auth.oauth.authServerMetadata(
      new Request(new URL(url, opts.appUrl).toString(), { method: "GET" }),
    );
    return stripHiddenAsFields(raw);
  }

  app.get("/.well-known/oauth-protected-resource", {
    schema: PROTECTED_RESOURCE_SCHEMA,
    handler: (req) => handleProtectedResource(req.url),
  });

  app.get("/.well-known/oauth-protected-resource/mcp", {
    schema: PROTECTED_RESOURCE_MCP_SCHEMA,
    handler: (req) => handleProtectedResource(req.url),
  });

  app.get("/.well-known/oauth-authorization-server", {
    schema: AUTH_SERVER_SCHEMA,
    handler: (req) => handleAuthServer(req.url),
  });

  app.get("/.well-known/oauth-authorization-server/api/auth", {
    schema: AUTH_SERVER_ISSUER_SCHEMA,
    handler: (req) => handleAuthServer(req.url),
  });
};
