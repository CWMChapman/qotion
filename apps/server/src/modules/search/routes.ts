import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { SEARCH_LIMIT } from "../../http/rate-limit.ts";
import { requireActor } from "../../http/request-ctx.ts";
import type { WorkspaceAccess } from "../workspaces/index.ts";
import { searchWorkspaceDoc } from "./route-doc.ts";
import type { SearchService } from "./service.ts";

export const searchRoutes: FastifyPluginAsync<{ search: SearchService; access: WorkspaceAccess }> = async (app, opts) => {
  const { search, access } = opts;
  const typed = app.withTypeProvider<ZodTypeProvider>();
  typed.get(
    "/api/v1/workspaces/:workspaceId/search",
    { schema: searchWorkspaceDoc, config: { rateLimit: SEARCH_LIMIT } },
    async (req) => {
      const ctx = await access.scopeCtx(requireActor(req), req.params.workspaceId);
      return search.search(ctx, req.query);
    },
  );
};
