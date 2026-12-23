import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { requireActor } from "../../../../http/request-ctx.ts";
import type { WorkspaceAccess } from "../../../workspaces/index.ts";
import { pageActivityRouteSchemas as schemas } from "./route-schemas.ts";
import type { PageActivityService } from "./service.ts";

export type PageActivityRoutesOptions = { activity: PageActivityService; access: WorkspaceAccess };

/** The page activity route; the handler pins the workspace, calls the service and replies. */
export const pageActivityRoutes: FastifyPluginAsync<PageActivityRoutesOptions> = async (app, { activity, access }) => {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.get(
    "/api/v1/workspaces/:workspaceId/pages/:pageId/activity",
    { schema: schemas.listPageActivity },
    async (req) => {
      const ctx = await access.scopeCtx(requireActor(req), req.params.workspaceId);
      return activity.listPageActivity(ctx, { ...req.query, pageId: req.params.pageId });
    },
  );
};
