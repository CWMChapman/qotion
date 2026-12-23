import { WorkspaceDetail, WorkspaceParams, WorkspacesResponse } from "@tn/core/contracts";
import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { requireActor } from "../../http/request-ctx.ts";
import { routeSchema } from "../../http/route-doc.ts";
import type { WorkspaceAccess } from "./access.ts";
import type { WorkspaceService } from "./service.ts";

const EXAMPLE_WORKSPACE = {
  id: "01950000-0000-7000-8000-000000000010",
  slug: "ada-1a2b",
  name: "Ada's workspace",
  icon: null,
  kind: "personal" as const,
  role: "owner" as const,
};

const EXAMPLE_TEAM = {
  id: "01950000-0000-7000-8000-000000000020",
  name: "General",
  icon: null,
  visibility: "open" as const,
  kind: "team" as const,
  isDefault: true,
  myRole: "owner" as const,
};

export type WorkspacesRoutesDeps = { service: WorkspaceService; access: WorkspaceAccess };

export function workspacesRoutes(deps: WorkspacesRoutesDeps): FastifyPluginAsync {
  return async (app) => {
    const typed = app.withTypeProvider<ZodTypeProvider>();

    typed.get(
      "/api/v1/workspaces",
      {
        schema: routeSchema({
          operationId: "listWorkspaces",
          summary: "List my workspaces",
          description:
            "Lists the workspaces the pinned account belongs to, with its role in each. " +
            "Creates the account's personal workspace first when it is missing.",
          tags: ["workspaces"],
          auth: "session",
          response: {
            status: 200,
            schema: WorkspacesResponse,
            description: "The account's workspaces, oldest first",
            example: { workspaces: [EXAMPLE_WORKSPACE], lastWorkspaceId: EXAMPLE_WORKSPACE.id },
          },
          errors: [],
        }),
      },
      async (req) => deps.service.list(requireActor(req), undefined),
    );

    typed.get(
      "/api/v1/workspaces/:workspaceId",
      {
        schema: routeSchema({
          operationId: "getWorkspace",
          summary: "Get a workspace",
          description:
            "Returns the workspace and the teams the pinned account may see. " +
            "Private teams the account is not in are omitted. A workspace the account is not in answers 404.",
          tags: ["workspaces"],
          auth: "session",
          params: WorkspaceParams,
          response: {
            status: 200,
            schema: WorkspaceDetail,
            description: "The workspace and its visible teams",
            example: { workspace: EXAMPLE_WORKSPACE, teams: [EXAMPLE_TEAM] },
          },
          errors: ["NOT_FOUND"],
        }),
      },
      async (req) => {
        const ctx = await deps.access.scopeCtx(requireActor(req), req.params.workspaceId);
        return deps.service.get(ctx, undefined);
      },
    );
  };
}
