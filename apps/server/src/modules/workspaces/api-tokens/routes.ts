import {
  ApiTokenIdParam,
  ApiTokenList,
  CreateApiTokenRequest,
  CreateApiTokenResponse,
  MUTATION_HEADER,
  WorkspaceParams,
} from "@tn/core/contracts";
import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { requireActor } from "../../../http/request-ctx.ts";
import { routeSchema } from "../../../http/route-doc.ts";
import type { WorkspaceAccess } from "../access.ts";
import type { ApiTokenService } from "./service.ts";

const MUTATION_BODY_LIMIT = 16_384;
const EXAMPLE_INFO = {
  id: "tok_01950000000070008000000000d1",
  name: "CI agent",
  prefix: "tn_pat_AbCdE",
  scope: "read" as const,
  expiresAt: null,
  lastUsedAt: null,
  createdAt: "2026-12-09T10:00:00.000Z",
};
const EXAMPLE_RAW_TOKEN = `tn_pat_${"A".repeat(43)}`;

const MutationHeaders = z.object({
  [MUTATION_HEADER]: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,64}$/)
    .optional()
    .meta({ description: "Optional idempotency key for retrying this mutation" }),
});

const LIST_TOKENS_SCHEMA = routeSchema({
  operationId: "listApiTokens",
  summary: "List active API tokens",
  description:
    "Lists the caller's own active personal API tokens in the workspace. " +
    "Never returns the raw token or its hash, only the 12-character prefix.",
  tags: ["api-tokens"],
  auth: "session",
  params: WorkspaceParams,
  response: {
    status: 200,
    schema: ApiTokenList,
    description: "The caller's active API tokens in this workspace",
    example: { items: [EXAMPLE_INFO] },
  },
  errors: ["NOT_FOUND", "FORBIDDEN"],
});

const CREATE_TOKEN_SCHEMA = routeSchema({
  operationId: "createApiToken",
  summary: "Create a personal API token",
  description:
    "Creates a personal API token bound to this workspace (at most 20 active per user per workspace). " +
    "The raw token is shown once; replaying the same X-TN-Mutation-Id returns token: null.",
  tags: ["api-tokens"],
  auth: "session",
  params: WorkspaceParams,
  headers: MutationHeaders,
  body: CreateApiTokenRequest,
  response: {
    status: 201,
    schema: CreateApiTokenResponse,
    description: "The newly created API token (shown once) and its metadata",
    example: { token: EXAMPLE_RAW_TOKEN, info: EXAMPLE_INFO },
  },
  errors: ["VALIDATION_FAILED", "FORBIDDEN", "NOT_FOUND", "IDEMPOTENCY_CONFLICT"],
});

const REVOKE_TOKEN_SCHEMA = routeSchema({
  operationId: "revokeApiToken",
  summary: "Revoke a personal API token",
  description:
    "Revokes one of the caller's own active personal API tokens in the workspace. " +
    "Idempotent across retries with the same X-TN-Mutation-Id header.",
  tags: ["api-tokens"],
  auth: "session",
  method: "DELETE",
  params: ApiTokenIdParam,
  headers: MutationHeaders,
  response: { status: 204, description: "The API token was revoked" },
  errors: ["NOT_FOUND", "FORBIDDEN"],
});

export type ApiTokenRoutesDeps = { service: ApiTokenService; access: WorkspaceAccess };

export function apiTokenRoutes(deps: ApiTokenRoutesDeps): FastifyPluginAsync {
  return async (app) => {
    const typed = app.withTypeProvider<ZodTypeProvider>();

    typed.get("/api/v1/workspaces/:workspaceId/api-tokens", { schema: LIST_TOKENS_SCHEMA }, async (req) => {
      const ctx = await deps.access.scopeCtx(requireActor(req), req.params.workspaceId);
      return deps.service.list(ctx, undefined);
    });

    typed.post(
      "/api/v1/workspaces/:workspaceId/api-tokens",
      { bodyLimit: MUTATION_BODY_LIMIT, schema: CREATE_TOKEN_SCHEMA },
      async (req, reply) => {
        const ctx = await deps.access.scopeCtx(requireActor(req), req.params.workspaceId);
        return reply.code(201).send(await deps.service.create(ctx, req.body));
      },
    );

    typed.delete(
      "/api/v1/workspaces/:workspaceId/api-tokens/:tokenId",
      { schema: REVOKE_TOKEN_SCHEMA },
      async (req, reply) => {
        const ctx = await deps.access.scopeCtx(requireActor(req), req.params.workspaceId);
        await deps.service.revoke(ctx, { tokenId: req.params.tokenId });
        return reply.code(204).send();
      },
    );
  };
}
