import { JoinTeamResponse, ListTeamJoinRequestsResponse } from "@tn/core/contracts";
import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { requireActor } from "../../../../../http/request-ctx.ts";
import { routeSchema } from "../../../../../http/route-doc.ts";
import {
  TEAM_MUTATE_BODY_LIMIT,
  TEAMS_WRITE_LIMIT,
  TeamMemberParams,
  TeamParams,
  type TeamMembershipRoutesDeps,
} from "../route-shared.ts";

const USER_ID = "01950000-0000-7000-8000-000000000002";

const joinTeamDoc = routeSchema({
  operationId: "joinTeam",
  summary: "Join or request to join a teamspace",
  description:
    "Joins an open teamspace immediately or files a join request for a closed teamspace. Private teamspaces answer 404 for non-members.",
  tags: ["teams"],
  auth: "session",
  method: "POST",
  params: TeamParams,
  response: {
    status: 200,
    schema: JoinTeamResponse,
    description: "Whether the caller joined immediately or filed a join request",
    example: { status: "requested" },
  },
  errors: ["FORBIDDEN", "NOT_FOUND"],
});

const listTeamJoinRequestsDoc = routeSchema({
  operationId: "listTeamJoinRequests",
  summary: "List pending teamspace join requests",
  description: "Lists pending join requests for a teamspace. Requires team management permission.",
  tags: ["teams"],
  auth: "session",
  params: TeamParams,
  response: {
    status: 200,
    schema: ListTeamJoinRequestsResponse,
    description: "Pending join requests, oldest first",
    example: {
      requests: [{ userId: USER_ID, name: "Grace Hopper", image: null, createdAt: "2026-12-09T11:00:00.000Z" }],
    },
  },
  errors: ["FORBIDDEN", "NOT_FOUND"],
});

const approveTeamJoinRequestDoc = routeSchema({
  operationId: "approveTeamJoinRequest",
  summary: "Approve a teamspace join request",
  description:
    "Approves a pending join request for this teamspace, adding the requester as a member and removing the request.",
  tags: ["teams"],
  auth: "session",
  method: "POST",
  params: TeamMemberParams,
  response: {
    status: 204,
    description: "Join request approved",
  },
  errors: ["FORBIDDEN", "NOT_FOUND"],
});

const denyTeamJoinRequestDoc = routeSchema({
  operationId: "denyTeamJoinRequest",
  summary: "Deny a teamspace join request",
  description: "Denies a pending join request for this teamspace and removes the request row.",
  tags: ["teams"],
  auth: "session",
  method: "POST",
  params: TeamMemberParams,
  response: {
    status: 204,
    description: "Join request denied",
  },
  errors: ["FORBIDDEN", "NOT_FOUND"],
});

export function teamRequestRoutes(deps: TeamMembershipRoutesDeps): FastifyPluginAsync {
  return async (app) => {
    const typed = app.withTypeProvider<ZodTypeProvider>();

    typed.post(
      "/api/v1/workspaces/:workspaceId/teams/:teamId/join",
      { schema: joinTeamDoc, config: { rateLimit: TEAMS_WRITE_LIMIT }, bodyLimit: TEAM_MUTATE_BODY_LIMIT },
      async (req) => {
        const ctx = await deps.access.scopeCtx(requireActor(req), req.params.workspaceId);
        return deps.service.join(ctx, { teamId: req.params.teamId });
      },
    );

    typed.get("/api/v1/workspaces/:workspaceId/teams/:teamId/requests", { schema: listTeamJoinRequestsDoc }, async (req) => {
      const ctx = await deps.access.scopeCtx(requireActor(req), req.params.workspaceId);
      return deps.service.listRequests(ctx, { teamId: req.params.teamId });
    });

    typed.post(
      "/api/v1/workspaces/:workspaceId/teams/:teamId/requests/:userId/approve",
      { schema: approveTeamJoinRequestDoc, config: { rateLimit: TEAMS_WRITE_LIMIT }, bodyLimit: TEAM_MUTATE_BODY_LIMIT },
      async (req, reply) => {
        const ctx = await deps.access.scopeCtx(requireActor(req), req.params.workspaceId);
        await deps.service.approve(ctx, { teamId: req.params.teamId, userId: req.params.userId });
        return reply.code(204).send();
      },
    );

    typed.post(
      "/api/v1/workspaces/:workspaceId/teams/:teamId/requests/:userId/deny",
      { schema: denyTeamJoinRequestDoc, config: { rateLimit: TEAMS_WRITE_LIMIT }, bodyLimit: TEAM_MUTATE_BODY_LIMIT },
      async (req, reply) => {
        const ctx = await deps.access.scopeCtx(requireActor(req), req.params.workspaceId);
        await deps.service.deny(ctx, { teamId: req.params.teamId, userId: req.params.userId });
        return reply.code(204).send();
      },
    );
  };
}
