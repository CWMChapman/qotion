import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { requireActor } from "../../../http/request-ctx.ts";
import type { WorkspaceAccess } from "../../workspaces/index.ts";
import { pageTemplateRouteSchemas as schemas } from "./route-schemas.ts";
import type { PageTemplateService } from "./service.ts";

export type PageTemplatesRoutesOptions = { pageTemplates: PageTemplateService; access: WorkspaceAccess };

const BASE = "/api/v1/workspaces/:workspaceId/page-templates";

/** The page template gallery routes. */
export const pageTemplatesRoutes: FastifyPluginAsync<PageTemplatesRoutesOptions> = async (app, { pageTemplates, access }) => {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.get(BASE, { schema: schemas.listPageTemplates }, async (req) =>
    pageTemplates.list(await access.scopeCtx(requireActor(req), req.params.workspaceId), req.query),
  );

  typed.post(`${BASE}/:templateId/pages`, { schema: schemas.applyPageTemplate }, async (req, reply) => {
    const ctx = await access.scopeCtx(requireActor(req), req.params.workspaceId);
    const created = await pageTemplates.apply(ctx, { ...req.body, templateId: req.params.templateId });
    return reply.code(201).send(created);
  });
};
