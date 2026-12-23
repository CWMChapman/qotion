import {
  CreateTeamRequest,
  DeleteTeamRequest,
  ListTeamsResponse,
  TeamId,
  TeamResponse,
  UpdateTeamRequest,
  WorkspaceParams,
} from "@tn/core/contracts";
import type { FastifyInstance, FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { requireActor, type RateLimitConfig } from "../../../http/request-ctx.ts";
import { routeSchema } from "../../../http/route-doc.ts";
import type { WorkspaceAccess } from "../access.ts";
import type { TeamService } from "./service.ts";

const BODY_LIMIT = 16_384;
const TEAMS_WRITE_LIMIT: RateLimitConfig = {
  bucket: "teams:write",
  max: 60,
  windowMs: 60_000,
  keyBy: "user",
};

const EXAMPLE_WORKSPACE_ID = "01950000-0000-7000-8000-000000000010";
const EXAMPLE_TEAM = {
  id: "01950000-0000-7000-8000-000000000021",
  name: "Design",
  icon: "🎨",
  visibility: "closed" as const,
  kind: "team" as const,
  memberCount: 3,
  myRole: "owner" as const,
  requested: false,
};

const TeamParams = WorkspaceParams.extend({ teamId: TeamId }).meta({
  description: "Path parameters of a teamspace inside a workspace",
  examples: [{ workspaceId: EXAMPLE_WORKSPACE_ID, teamId: EXAMPLE_TEAM.id }],
});

export interface TeamsPluginDeps {
  service: TeamService;
  access: Pick<WorkspaceAccess, "scopeCtx">;
}

function registerListTeams(app: FastifyInstance, opts: TeamsPluginDeps): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  typed.get(
    "/api/v1/workspaces/:workspaceId/teams",
    {
      schema: routeSchema({
        operationId: "listWorkspaceTeams",
        summary: "List workspace teamspaces",
        description:
          "Lists teamspaces the pinned account can read in the workspace, with member count, role, and pending join request flag.",
        tags: ["teams"],
        auth: "session",
        params: WorkspaceParams,
        response: {
          status: 200,
          schema: ListTeamsResponse,
          description: "Teamspaces visible to the caller",
          example: { teams: [EXAMPLE_TEAM] },
        },
        errors: ["NOT_FOUND", "FORBIDDEN"],
      }),
    },
    async (req) => {
      const ctx = await opts.access.scopeCtx(requireActor(req), req.params.workspaceId);
      return opts.service.list(ctx, undefined);
    },
  );
}

function registerCreateTeam(app: FastifyInstance, opts: TeamsPluginDeps): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  typed.post(
    "/api/v1/workspaces/:workspaceId/teams",
    {
      bodyLimit: BODY_LIMIT,
      config: { rateLimit: TEAMS_WRITE_LIMIT },
      schema: routeSchema({
        operationId: "createTeam",
        summary: "Create a teamspace",
        description: "Creates a new teamspace in the workspace; the caller becomes its owner.",
        tags: ["teams"],
        auth: "session",
        method: "POST",
        params: WorkspaceParams,
        body: CreateTeamRequest,
        response: {
          status: 201,
          schema: TeamResponse,
          description: "The created teamspace",
          example: { team: EXAMPLE_TEAM },
        },
        errors: ["NOT_FOUND", "FORBIDDEN"],
      }),
    },
    async (req, reply) => {
      const ctx = await opts.access.scopeCtx(requireActor(req), req.params.workspaceId);
      const created = await opts.service.create(ctx, req.body);
      return reply.code(201).send(created);
    },
  );
}

function registerUpdateTeam(app: FastifyInstance, opts: TeamsPluginDeps): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  typed.patch(
    "/api/v1/workspaces/:workspaceId/teams/:teamId",
    {
      bodyLimit: BODY_LIMIT,
      config: { rateLimit: TEAMS_WRITE_LIMIT },
      schema: routeSchema({
        operationId: "updateTeam",
        summary: "Update a teamspace",
        description:
          "Renames a teamspace, changes its icon, or changes its visibility. Private teams hidden from the caller return 404.",
        tags: ["teams"],
        auth: "session",
        method: "PATCH",
        params: TeamParams,
        body: UpdateTeamRequest,
        response: {
          status: 200,
          schema: TeamResponse,
          description: "The updated teamspace",
          example: { team: EXAMPLE_TEAM },
        },
        errors: ["NOT_FOUND", "FORBIDDEN"],
      }),
    },
    async (req) => {
      const ctx = await opts.access.scopeCtx(requireActor(req), req.params.workspaceId);
      return opts.service.update(ctx, { teamId: req.params.teamId, ...req.body });
    },
  );
}

function registerDeleteTeam(app: FastifyInstance, opts: TeamsPluginDeps): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  typed.delete(
    "/api/v1/workspaces/:workspaceId/teams/:teamId",
    {
      bodyLimit: BODY_LIMIT,
      config: { rateLimit: TEAMS_WRITE_LIMIT },
      schema: routeSchema({
        operationId: "deleteTeam",
        summary: "Delete a teamspace",
        description:
          "Deletes a teamspace, moving its pages to another teamspace or to the caller's Trash. " +
          "Requires team.manage; the default General teamspace and personal teamspaces cannot be deleted.",
        tags: ["teams"],
        auth: "session",
        method: "DELETE",
        params: TeamParams,
        body: DeleteTeamRequest,
        response: { status: 204, description: "The teamspace was deleted" },
        errors: ["FORBIDDEN", "NOT_FOUND"],
      }),
    },
    async (req, reply) => {
      const ctx = await opts.access.scopeCtx(requireActor(req), req.params.workspaceId);
      await opts.service.remove(ctx, { teamId: req.params.teamId, ...req.body });
      return reply.code(204).send();
    },
  );
}

/** Teamspaces routes (`/api/v1/workspaces/:workspaceId/teams`). */
export const teamsPlugin: FastifyPluginAsync<TeamsPluginDeps> = async (app, opts) => {
  registerListTeams(app, opts);
  registerCreateTeam(app, opts);
  registerUpdateTeam(app, opts);
  registerDeleteTeam(app, opts);
};
