import {
  CreateWorkspaceRequest,
  CreateWorkspaceResponse,
  DeleteWorkspaceRequest,
  UpdateWorkspaceRequest,
  UpdateWorkspaceResponse,
  WorkspaceParams,
} from "@tn/core/contracts";
import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { requireActor, type RateLimitConfig } from "../../../http/request-ctx.ts";
import { routeSchema } from "../../../http/route-doc.ts";
import type { WorkspaceAccess } from "../access.ts";
import type { ManageService } from "./service.ts";

export interface ManageWorkspacesPluginOptions {
  service: ManageService;
  access: WorkspaceAccess;
}

const MUTATING_BODY_LIMIT = 16_384;

const WORKSPACES_CREATE_LIMIT: RateLimitConfig = {
  bucket: "workspaces:create",
  max: 20,
  windowMs: 24 * 60 * 60 * 1000,
  keyBy: "user",
};

const MEMBERS_WRITE_LIMIT: RateLimitConfig = {
  bucket: "members:write",
  max: 30,
  windowMs: 60_000,
  keyBy: "user",
};

const EXAMPLE_WORKSPACE = {
  id: "01950000-0000-7000-8000-000000000011",
  slug: "design-team",
  name: "Design team",
  icon: "🎨",
  kind: "shared" as const,
  role: "owner" as const,
};

const createWorkspaceSchema = routeSchema({
  operationId: "createWorkspace",
  summary: "Create a shared workspace",
  description:
    "Creates a new shared workspace with the pinned user as owner and an open default General team. " +
    "Idempotent across retries with the same X-TN-Mutation-Id.",
  tags: ["workspaces"],
  auth: "session",
  method: "POST",
  body: CreateWorkspaceRequest,
  response: {
    status: 201,
    schema: CreateWorkspaceResponse,
    description: "The created shared workspace",
    example: { workspace: EXAMPLE_WORKSPACE },
  },
  errors: ["FORBIDDEN", "CONFLICT"],
});

const updateWorkspaceSchema = routeSchema({
  operationId: "updateWorkspace",
  summary: "Update a workspace",
  description:
    "Renames a workspace or updates its icon (null clears the icon). " +
    "Requires workspace owner or admin role; non-members answer 404.",
  tags: ["workspaces"],
  auth: "session",
  method: "PATCH",
  params: WorkspaceParams,
  body: UpdateWorkspaceRequest,
  response: {
    status: 200,
    schema: UpdateWorkspaceResponse,
    description: "The workspace after the update",
    example: { workspace: { ...EXAMPLE_WORKSPACE, name: "Design" } },
  },
  errors: ["NOT_FOUND", "FORBIDDEN"],
});

const deleteWorkspaceSchema = routeSchema({
  operationId: "deleteWorkspace",
  summary: "Delete a shared workspace",
  description:
    "Soft-deletes a shared workspace for every member after the caller types its exact name. " +
    "Access ends immediately (sockets, collab, MCP grants and API tokens are revoked); data is purged after 30 days. " +
    "Requires the owner role; personal workspaces cannot be deleted.",
  tags: ["workspaces"],
  auth: "session",
  method: "DELETE",
  params: WorkspaceParams,
  body: DeleteWorkspaceRequest,
  response: { status: 204, description: "The workspace was deleted" },
  errors: ["FORBIDDEN", "NOT_FOUND"],
});

/** Shared-workspace create, rename/icon update and delete routes (`/api/v1/workspaces`). */
export const manageWorkspacesPlugin: FastifyPluginAsync<ManageWorkspacesPluginOptions> = async (app, opts) => {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.post(
    "/api/v1/workspaces",
    { bodyLimit: MUTATING_BODY_LIMIT, config: { rateLimit: WORKSPACES_CREATE_LIMIT }, schema: createWorkspaceSchema },
    async (req, reply) => {
      const created = await opts.service.create(requireActor(req), req.body);
      return reply.code(201).send(created);
    },
  );

  typed.patch(
    "/api/v1/workspaces/:workspaceId",
    { bodyLimit: MUTATING_BODY_LIMIT, config: { rateLimit: MEMBERS_WRITE_LIMIT }, schema: updateWorkspaceSchema },
    async (req) => {
      const ctx = await opts.access.scopeCtx(requireActor(req), req.params.workspaceId);
      return opts.service.update(ctx, req.body);
    },
  );

  typed.delete(
    "/api/v1/workspaces/:workspaceId",
    { bodyLimit: MUTATING_BODY_LIMIT, config: { rateLimit: MEMBERS_WRITE_LIMIT }, schema: deleteWorkspaceSchema },
    async (req, reply) => {
      const ctx = await opts.access.scopeCtx(requireActor(req), req.params.workspaceId);
      await opts.service.remove(ctx, req.body);
      return reply.code(204).send();
    },
  );
};
