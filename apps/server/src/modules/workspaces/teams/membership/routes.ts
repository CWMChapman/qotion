import { AddTeamMemberRequest, ListTeamMembersResponse, TeamMemberResponse, UpdateTeamMemberRoleRequest } from "@tn/core/contracts";
import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { requireActor } from "../../../../http/request-ctx.ts";
import { routeSchema } from "../../../../http/route-doc.ts";
import { TEAM_MUTATE_BODY_LIMIT, TEAMS_WRITE_LIMIT, TeamMemberParams, TeamParams, type TeamMembershipRoutesDeps } from "./route-shared.ts";
import { teamRequestRoutes } from "./requests/routes.ts";

export type { TeamMembershipRoutesDeps } from "./route-shared.ts";

const USER_ID = "01950000-0000-7000-8000-000000000002";

const EXAMPLE_MEMBER = {
  userId: USER_ID,
  name: "Grace Hopper",
  image: null,
  role: "member" as const,
};

const listTeamMembersDoc = routeSchema({
  operationId: "listTeamMembers",
  summary: "List teamspace members",
  description:
    "Lists members of a readable teamspace. Private teams the caller does not belong to answer 404. Agents are denied.",
  tags: ["teams"],
  auth: "session",
  params: TeamParams,
  response: {
    status: 200,
    schema: ListTeamMembersResponse,
    description: "Members of the teamspace",
    example: { members: [EXAMPLE_MEMBER] },
  },
  errors: ["FORBIDDEN", "NOT_FOUND"],
});

const addTeamMemberDoc = routeSchema({
  operationId: "addTeamMember",
  summary: "Add a teamspace member",
  description:
    "Adds an existing workspace member to the teamspace with the given role. Requires team management permission.",
  tags: ["teams"],
  auth: "session",
  params: TeamParams,
  body: AddTeamMemberRequest,
  response: {
    status: 201,
    schema: TeamMemberResponse,
    description: "The added teamspace member",
    example: { member: EXAMPLE_MEMBER },
  },
  errors: ["FORBIDDEN", "NOT_FOUND", "CONFLICT"],
});

const updateTeamMemberRoleDoc = routeSchema({
  operationId: "updateTeamMemberRole",
  summary: "Update a teamspace member's role",
  description:
    "Changes a teamspace member's role between owner and member. Demoting the last team owner answers 409 LAST_OWNER unless the caller is a workspace owner or admin.",
  tags: ["teams"],
  auth: "session",
  params: TeamMemberParams,
  body: UpdateTeamMemberRoleRequest,
  response: {
    status: 200,
    schema: TeamMemberResponse,
    description: "The updated teamspace member",
    example: { member: { ...EXAMPLE_MEMBER, role: "owner" } },
  },
  errors: ["FORBIDDEN", "NOT_FOUND", "LAST_OWNER"],
});

const removeTeamMemberDoc = routeSchema({
  operationId: "removeTeamMember",
  summary: "Remove or leave a teamspace",
  description:
    "Removes a member from the teamspace, or leaves the teamspace when targeting self. Removing the last team owner answers 409 LAST_OWNER unless the caller is a workspace owner or admin.",
  tags: ["teams"],
  auth: "session",
  method: "DELETE",
  params: TeamMemberParams,
  response: {
    status: 204,
    description: "Member removed from the teamspace",
  },
  errors: ["FORBIDDEN", "NOT_FOUND", "LAST_OWNER"],
});

export function teamMemberRoutes(deps: TeamMembershipRoutesDeps): FastifyPluginAsync {
  return async (app) => {
    const typed = app.withTypeProvider<ZodTypeProvider>();

    typed.get("/api/v1/workspaces/:workspaceId/teams/:teamId/members", { schema: listTeamMembersDoc }, async (req) => {
      const ctx = await deps.access.scopeCtx(requireActor(req), req.params.workspaceId);
      return deps.service.listMembers(ctx, { teamId: req.params.teamId });
    });

    typed.post(
      "/api/v1/workspaces/:workspaceId/teams/:teamId/members",
      { schema: addTeamMemberDoc, config: { rateLimit: TEAMS_WRITE_LIMIT }, bodyLimit: TEAM_MUTATE_BODY_LIMIT },
      async (req, reply) => {
        const ctx = await deps.access.scopeCtx(requireActor(req), req.params.workspaceId);
        const created = await deps.service.addMember(ctx, { teamId: req.params.teamId, ...req.body });
        return reply.code(201).send(created);
      },
    );

    typed.patch(
      "/api/v1/workspaces/:workspaceId/teams/:teamId/members/:userId",
      { schema: updateTeamMemberRoleDoc, config: { rateLimit: TEAMS_WRITE_LIMIT }, bodyLimit: TEAM_MUTATE_BODY_LIMIT },
      async (req) => {
        const ctx = await deps.access.scopeCtx(requireActor(req), req.params.workspaceId);
        return deps.service.setMemberRole(ctx, {
          teamId: req.params.teamId,
          userId: req.params.userId,
          role: req.body.role,
        });
      },
    );

    typed.delete(
      "/api/v1/workspaces/:workspaceId/teams/:teamId/members/:userId",
      { schema: removeTeamMemberDoc, config: { rateLimit: TEAMS_WRITE_LIMIT }, bodyLimit: TEAM_MUTATE_BODY_LIMIT },
      async (req, reply) => {
        const ctx = await deps.access.scopeCtx(requireActor(req), req.params.workspaceId);
        await deps.service.removeMember(ctx, { teamId: req.params.teamId, userId: req.params.userId });
        return reply.code(204).send();
      },
    );
  };
}

export function teamMembershipPlugin(deps: TeamMembershipRoutesDeps): FastifyPluginAsync {
  return async (app) => {
    await app.register(teamMemberRoutes(deps));
    await app.register(teamRequestRoutes(deps));
  };
}
