import {
  OAUTH_ACCESS_TOKEN_SECONDS,
  OAuthAuthorizeQuery,
  OAuthClientInfo,
  OAuthRegisterRequest,
  OAuthTokenForm,
  OAuthTokenResponse,
} from "@tn/core/contracts";
import { z } from "zod";
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import type { Auth } from "../infra/auth/port.ts";
import { routeSchema } from "./route-doc.ts";

declare module "fastify" {
  interface FastifyContextConfig {
    allowMissingOrigin?: boolean;
  }
}

export interface OAuthRoutesOptions {
  auth: Auth;
  appUrl: string;
}

const EXAMPLE_CLIENT_ID = "dyn_3f9c1a7e5b2d4c60";
const EXAMPLE_REDIRECT = "https://claude.ai/api/mcp/auth_callback";

const REGISTER_SCHEMA = routeSchema({
  operationId: "oauthRegister",
  summary: "Register an OAuth MCP client",
  description: "Dynamic client registration (RFC 7591) for public PKCE clients; errors return OAuthErrorBody.",
  tags: ["oauth"],
  auth: "public",
  method: "POST",
  body: OAuthRegisterRequest,
  response: {
    status: 201,
    schema: OAuthClientInfo,
    description: "Registered public OAuth client",
    example: {
      client_id: EXAMPLE_CLIENT_ID,
      client_name: "Claude",
      redirect_uris: [EXAMPLE_REDIRECT],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      application_type: "web",
    },
  },
  errors: [],
});

const AUTHORIZE_SCHEMA = routeSchema({
  operationId: "oauthAuthorize",
  summary: "OAuth authorization endpoint",
  description: "Starts OAuth 2.1 PKCE S256 authorization, redirecting to sign-in, consent, or the client redirect URI.",
  tags: ["oauth"],
  auth: "public",
  method: "GET",
  // Unwrap `.meta({ id })` so fastify-swagger expands query parameters inline instead of crashing on a $ref.
  querystring: z.looseObject(OAuthAuthorizeQuery.shape),
  response: {
    status: 302,
    description: "Redirects to /sign-in, /oauth/consent, or the client redirect_uri",
  },
  errors: [],
});

const TOKEN_SCHEMA = routeSchema({
  operationId: "oauthToken",
  summary: "Exchange or refresh OAuth tokens",
  description: "Exchanges an authorization code with PKCE verifier or rotates a refresh token; errors return OAuthErrorBody.",
  tags: ["oauth"],
  auth: "public",
  method: "POST",
  body: OAuthTokenForm,
  response: {
    status: 200,
    schema: OAuthTokenResponse,
    description: "Short-lived JWT access token and rotating refresh token",
    example: {
      access_token: "eyJhbGciOiJFZERTQSJ9.e30.sig",
      token_type: "Bearer",
      expires_in: OAUTH_ACCESS_TOKEN_SECONDS,
      refresh_token: "rt_abc",
      scope: "",
    },
  },
  errors: [],
});

function copyOptionalHeader(req: FastifyRequest, headers: Headers, name: string): void {
  const val = req.headers[name];
  if (typeof val === "string" && val.length > 0) headers.set(name, val);
}

function copyResponseHeaders(res: Response, reply: FastifyReply, names: readonly string[]): void {
  for (const name of names) {
    const val = res.headers.get(name);
    if (val !== null) reply.header(name, val);
  }
  const setCookies = res.headers.getSetCookie();
  if (setCookies.length > 0) reply.header("set-cookie", setCookies);
}

async function sendAuthResponse(res: Response, reply: FastifyReply): Promise<FastifyReply> {
  copyResponseHeaders(res, reply, ["location", "cache-control", "pragma"]);
  const contentType = res.headers.get("content-type");
  const buf = Buffer.from(await res.arrayBuffer());
  if (res.status >= 400) {
    // Buffer reply skips Fastify's serializer so Better Auth's raw RFC 6749 OAuthErrorBody is preserved.
    reply.type(contentType ?? "application/json; charset=utf-8");
    return reply.code(res.status).send(buf);
  }
  if (buf.length === 0) return reply.code(res.status).send();
  if (contentType?.includes("application/json")) {
    return reply.code(res.status).send(JSON.parse(buf.toString("utf8")));
  }
  if (contentType !== null) reply.type(contentType);
  return reply.code(res.status).send(buf);
}

export const oauthRoutes: FastifyPluginAsync<OAuthRoutesOptions> = async (app, opts) => {
  const rawFormBodies = new WeakMap<object, string>();

  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (req, body, done) => {
    const raw = typeof body === "string" ? body : body.toString("utf8");
    rawFormBodies.set(req, raw);
    done(null, Object.fromEntries(new URLSearchParams(raw)));
  });

  app.post("/api/auth/oauth2/register", {
    schema: REGISTER_SCHEMA,
    config: {
      allowMissingOrigin: true,
      rateLimit: { bucket: "oauth-register", max: 10, windowMs: 3_600_000, keyBy: "ip" },
    },
    handler: async (req, reply) => {
      const headers = new Headers({ "content-type": "application/json" });
      copyOptionalHeader(req, headers, "accept");
      copyOptionalHeader(req, headers, "user-agent");
      const target = new URL(req.url, opts.appUrl).toString();
      const res = await opts.auth.handle(new Request(target, { method: "POST", headers, body: JSON.stringify(req.body) }));
      return sendAuthResponse(res, reply);
    },
  });

  app.get("/api/auth/oauth2/authorize", {
    schema: AUTHORIZE_SCHEMA,
    config: {
      rateLimit: { bucket: "oauth-authorize", max: 60, windowMs: 60_000, keyBy: "ip" },
    },
    handler: async (req, reply) => {
      const headers = new Headers();
      copyOptionalHeader(req, headers, "cookie");
      copyOptionalHeader(req, headers, "accept");
      copyOptionalHeader(req, headers, "user-agent");
      const target = new URL(req.url, opts.appUrl).toString();
      const res = await opts.auth.handle(new Request(target, { method: "GET", headers }));
      return sendAuthResponse(res, reply);
    },
  });

  app.post("/api/auth/oauth2/token", {
    schema: TOKEN_SCHEMA,
    config: {
      allowMissingOrigin: true,
      allowContentTypes: ["application/x-www-form-urlencoded"],
      rateLimit: { bucket: "oauth-token", max: 30, windowMs: 60_000, keyBy: "ip" },
    },
    handler: async (req, reply) => {
      const headers = new Headers({ "content-type": "application/x-www-form-urlencoded" });
      copyOptionalHeader(req, headers, "accept");
      copyOptionalHeader(req, headers, "user-agent");
      const rawBody = rawFormBodies.get(req) ?? "";
      const target = new URL(req.url, opts.appUrl).toString();
      const res = await opts.auth.handle(new Request(target, { method: "POST", headers, body: rawBody }));
      return sendAuthResponse(res, reply);
    },
  });
};
