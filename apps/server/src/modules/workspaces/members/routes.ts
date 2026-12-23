import {
  ListMembersResponse,
  UpdateMemberRoleRequest,
  UpdateMemberRoleResponse,
  UserId,
  WorkspaceParams,
} from "@tn/core/contracts";
import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { requireActor, type RateLimitConfig } from "../../../http/request-ctx.ts";
import { routeSchema } from "../../../http/route-doc.ts";
import type { WorkspaceAccess } from "../access.ts";
import type { MemberService } from "./service.ts";

const EXAMPLE_WORKSPACE_ID = "01950000-0000-7000-8000-000000000010";
const EXAMPLE_USER_ID = "01950000-0000-7000-8000-000000000002";
const EXAMPLE_MEMBER = {
  userId: EXAMPLE_USER_ID,
  name: "Grace Hopper",
  email: "grace@example.com",
  image: null,
  role: "member" as const,
  joinedAt: "2026-12-09T11:00:00.000Z",
};

const MUTATION_BODY_LIMIT = 16_384;
const MEMBERS_WRITE_LIMIT: RateLimitConfig = { bucket: "members:write", max: 30, windowMs: 60_000, keyBy: "user" };

const WorkspaceMemberParams = WorkspaceParams.extend({ userId: UserId }).meta({
  description: "Path parameters of a member inside a workspace",
  examples: [{ workspaceId: EXAMPLE_WORKSPACE_ID, userId: EXAMPLE_USER_ID }],
});

const LIST_MEMBERS_SCHEMA = routeSchema({
  operationId: "listWorkspaceMembers",
  summary: "List workspace members",
  description:
    "Lists every member of the workspace with their role and profile. " +
    "Available to any workspace member; agent actors are denied.",
  tags: ["members"],
  auth: "session",
  params: WorkspaceParams,
  response: {
    status: 200,
    schema: ListMembersResponse,
    description: "The workspace's members, oldest join first",
    example: { members: [EXAMPLE_MEMBER] },
  },
  errors: ["NOT_FOUND", "FORBIDDEN"],
});

const UPDATE_MEMBER_ROLE_SCHEMA = routeSchema({
  operationId: "updateWorkspaceMemberRole",
  summary: "Change a workspace member's role",
  description:
    "Updates a workspace member's role. Owners may set any role; admins may only change between admin and member. " +
    "Demoting the last owner fails with 409 LAST_OWNER.",
  tags: ["members"],
  auth: "session",
  method: "PATCH",
  params: WorkspaceMemberParams,
  body: UpdateMemberRoleRequest,
  response: {
    status: 200,
    schema: UpdateMemberRoleResponse,
    description: "The updated workspace member",
    example: { member: { ...EXAMPLE_MEMBER, role: "admin" } },
  },
  errors: ["NOT_FOUND", "FORBIDDEN", "ROLE_NOT_ALLOWED", "LAST_OWNER"],
});

const REMOVE_MEMBER_SCHEMA = routeSchema({
  operationId: "removeWorkspaceMember",
  summary: "Remove or leave a workspace",
  description:
    "Removes a member from the workspace, or leaves when targeting self. " +
    "Admins cannot remove owners; the last owner cannot leave or be removed (409 LAST_OWNER).",
  tags: ["members"],
  auth: "session",
  method: "DELETE",
  params: WorkspaceMemberParams,
  response: { status: 204, description: "Member removed from the workspace" },
  errors: ["NOT_FOUND", "FORBIDDEN", "ROLE_NOT_ALLOWED", "LAST_OWNER"],
});

export type MembersPluginDeps = { service: MemberService; access: WorkspaceAccess };

export function membersPlugin(deps: MembersPluginDeps): FastifyPluginAsync {
  return async (app) => {
    const typed = app.withTypeProvider<ZodTypeProvider>();

    typed.get("/api/v1/workspaces/:workspaceId/members", { schema: LIST_MEMBERS_SCHEMA }, async (req) => {
      const ctx = await deps.access.scopeCtx(requireActor(req), req.params.workspaceId);
      return deps.service.list(ctx, undefined);
    });

    typed.patch(
      "/api/v1/workspaces/:workspaceId/members/:userId",
      { bodyLimit: MUTATION_BODY_LIMIT, config: { rateLimit: MEMBERS_WRITE_LIMIT }, schema: UPDATE_MEMBER_ROLE_SCHEMA },
      async (req) => {
        const ctx = await deps.access.scopeCtx(requireActor(req), req.params.workspaceId);
        return deps.service.setRole(ctx, { userId: req.params.userId, role: req.body.role });
      },
    );

    typed.delete(
      "/api/v1/workspaces/:workspaceId/members/:userId",
      { bodyLimit: MUTATION_BODY_LIMIT, config: { rateLimit: MEMBERS_WRITE_LIMIT }, schema: REMOVE_MEMBER_SCHEMA },
      async (req, reply) => {
        const ctx = await deps.access.scopeCtx(requireActor(req), req.params.workspaceId);
        await deps.service.remove(ctx, { userId: req.params.userId });
        return reply.code(204).send();
      },
    );
  };
}
