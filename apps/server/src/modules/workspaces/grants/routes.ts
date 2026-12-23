import {
  ConsentIdParam,
  McpConnection,
  McpGrantList,
  OAuthConsentInfo,
  OAuthConsentInfoQuery,
  OAuthConsentRequest,
  OAuthConsentResponse,
  UpdateMcpGrantRequest,
  type UserId,
} from "@tn/core/contracts";
import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { AppError } from "../../../errors.ts";
import { requireActor, type RateLimitConfig } from "../../../http/request-ctx.ts";
import { routeSchema } from "../../../http/route-doc.ts";
import type { GrantService } from "./service.ts";

const EXAMPLE_CLIENT_ID = "dyn_3f9c1a7e5b2d4c60";
const CONSENT_INFO_LIMIT: RateLimitConfig = { bucket: "oauth-consent-info", max: 60, windowMs: 60_000, keyBy: "user" };

function toWebHeaders(raw: FastifyRequest["headers"]): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string") headers.set(key, value);
    else if (Array.isArray(value)) for (const item of value) headers.append(key, item);
  }
  return headers;
}

const GET_CONSENT_INFO_SCHEMA = routeSchema({
  operationId: "getOAuthConsentInfo",
  summary: "Get OAuth consent info",
  description:
    "Validates the signed authorize query string and returns the OAuth client's name and redirect host for the consent screen.",
  tags: ["oauth"],
  auth: "session",
  // Inline object without `.meta({ id })` so @fastify/swagger can expand querystring parameters.
  querystring: z.object(OAuthConsentInfoQuery.shape),
  response: {
    status: 200,
    schema: OAuthConsentInfo,
    description: "Validated client info for the consent prompt",
    example: { clientId: EXAMPLE_CLIENT_ID, name: "Claude", redirectHost: "claude.ai" },
  },
  errors: ["NOT_FOUND"],
});

const SUBMIT_CONSENT_SCHEMA = routeSchema({
  operationId: "submitOAuthConsent",
  summary: "Submit OAuth consent decision",
  description:
    "Accepts or denies an OAuth client's authorization request. Accepting creates per-workspace grants atomically and returns the redirect URI.",
  tags: ["oauth"],
  auth: "session",
  method: "POST",
  body: OAuthConsentRequest,
  response: {
    status: 200,
    schema: OAuthConsentResponse,
    description: "Redirect URI carrying the authorization code or denial",
    example: { redirectUri: "https://claude.ai/api/mcp/auth_callback?code=abc&state=xyz" },
  },
  errors: ["FORBIDDEN", "NOT_FOUND"],
});

const LIST_GRANTS_SCHEMA = routeSchema({
  operationId: "listMcpGrants",
  summary: "List active MCP connections",
  description: "Lists the signed-in user's active OAuth MCP connections and the workspaces granted to each.",
  tags: ["oauth"],
  auth: "session",
  response: {
    status: 200,
    schema: McpGrantList,
    description: "Active MCP connections, newest first",
    example: { items: [] },
  },
  errors: [],
});

const REVOKE_GRANT_SCHEMA = routeSchema({
  operationId: "revokeMcpGrant",
  summary: "Revoke an MCP connection",
  description: "Revokes all workspace grants for the given consent and revokes the client's OAuth tokens.",
  tags: ["oauth"],
  auth: "session",
  method: "DELETE",
  params: ConsentIdParam,
  response: { status: 204, description: "MCP connection revoked" },
  errors: ["NOT_FOUND"],
});

const UPDATE_GRANT_SCHEMA = routeSchema({
  operationId: "updateMcpGrant",
  summary: "Change an MCP connection's workspaces",
  description:
    "Replaces the workspaces an existing MCP connection may use, without revoking it: removed workspaces stop working on the next tool call, and the consent and its tokens are kept.",
  tags: ["oauth"],
  auth: "session",
  method: "PUT",
  params: ConsentIdParam,
  body: UpdateMcpGrantRequest,
  response: {
    status: 200,
    schema: McpConnection,
    description: "The updated connection",
    example: { consentId: "01950000-0000-7000-8000-0000000000c1", clientId: EXAMPLE_CLIENT_ID, clientName: "Claude", workspaces: [], createdAt: "2026-12-09T10:00:00.000Z" },
  },
  errors: ["VALIDATION_FAILED", "FORBIDDEN", "NOT_FOUND"],
});

export type GrantRoutesDeps = {
  service: GrantService;
  activeSessionUser?: (headers: Headers) => Promise<UserId | null>;
};

export function grantRoutes(deps: GrantRoutesDeps): FastifyPluginAsync {
  return async (app) => {
    const typed = app.withTypeProvider<ZodTypeProvider>();

    typed.get(
      "/api/v1/oauth/consent-info",
      { config: { rateLimit: CONSENT_INFO_LIMIT }, schema: GET_CONSENT_INFO_SCHEMA },
      async (req) => deps.service.consentInfo(requireActor(req), req.query.oauthQuery),
    );

    typed.post("/api/v1/oauth/consents", { schema: SUBMIT_CONSENT_SCHEMA }, async (req) => {
      const ctx = requireActor(req);
      const headers = toWebHeaders(req.headers);
      if (deps.activeSessionUser !== undefined && ctx.actor.kind === "user") {
        // Fail closed: Better Auth issues the code for the active cookie's user, so grants must be for that user.
        const activeUser = await deps.activeSessionUser(headers);
        if (activeUser === null || activeUser !== ctx.actor.userId) throw new AppError("ACCOUNT_MISMATCH");
      }
      return deps.service.createConsent(ctx, { ...req.body, headers });
    });

    typed.get("/api/v1/me/mcp-grants", { schema: LIST_GRANTS_SCHEMA }, async (req) =>
      deps.service.list(requireActor(req), undefined),
    );

    typed.delete("/api/v1/me/mcp-grants/:consentId", { schema: REVOKE_GRANT_SCHEMA }, async (req, reply) => {
      await deps.service.revoke(requireActor(req), req.params.consentId);
      return reply.status(204).send();
    });

    typed.put("/api/v1/me/mcp-grants/:consentId", { schema: UPDATE_GRANT_SCHEMA }, async (req) =>
      deps.service.update(requireActor(req), { consentId: req.params.consentId, workspaceIds: req.body.workspaceIds }),
    );
  };
}
