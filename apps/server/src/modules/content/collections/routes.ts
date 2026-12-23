import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { requireActor } from "../../../http/request-ctx.ts";
import type { WorkspaceAccess } from "../../workspaces/index.ts";
import { DB_RATE_LIMITS } from "../schema/route-errors.ts";
import { collectionRouteSchemas as schemas } from "./route-schemas.ts";
import type { CollectionService } from "./service.ts";
import { templateRouteSchemas } from "./template-route-schemas.ts";

export type CollectionsRoutesOptions = { collections: CollectionService; access: WorkspaceAccess };

const BASE = "/api/v1/workspaces/:workspaceId";
const TEMPLATES = `${BASE}/collections/:id/templates`;

/** The database template routes, registered by `collectionsRoutes`. */
const templateRoutes: FastifyPluginAsync<CollectionsRoutesOptions> = async (
  app,
  { collections, access },
) => {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const scope = (req: Parameters<typeof requireActor>[0], workspaceId: Parameters<typeof access.scopeCtx>[1]) =>
    access.scopeCtx(requireActor(req), workspaceId);
  const read = { rateLimit: DB_RATE_LIMITS.read };
  const write = { rateLimit: DB_RATE_LIMITS.write };

  typed.get(TEMPLATES, { schema: templateRouteSchemas.listTemplates, config: read }, async (req) =>
    collections.listTemplates(await scope(req, req.params.workspaceId), { collectionId: req.params.id }),
  );

  typed.post(TEMPLATES, { schema: templateRouteSchemas.createTemplate, config: write }, async (req, reply) => {
    const ctx = await scope(req, req.params.workspaceId);
    const created = await collections.createTemplate(ctx, { ...req.body, collectionId: req.params.id });
    return reply.code(201).send(created);
  });

  typed.post(`${TEMPLATES}/:templateId/duplicate`, { schema: templateRouteSchemas.duplicateTemplate, config: write }, async (req, reply) => {
    const ctx = await scope(req, req.params.workspaceId);
    const { id: collectionId, templateId } = req.params;
    return reply.code(201).send(await collections.duplicateTemplate(ctx, { collectionId, templateId }));
  });

  typed.delete(`${TEMPLATES}/:templateId`, { schema: templateRouteSchemas.deleteTemplate, config: write }, async (req) => {
    const { id: collectionId, templateId } = req.params;
    return collections.deleteTemplate(await scope(req, req.params.workspaceId), { collectionId, templateId });
  });

  typed.put(`${TEMPLATES}/:templateId/position`, { schema: templateRouteSchemas.moveTemplate, config: write }, async (req) => {
    const { id: collectionId, templateId } = req.params;
    return collections.moveTemplate(await scope(req, req.params.workspaceId), { ...req.body, collectionId, templateId });
  });

  typed.put(`${TEMPLATES}/default`, { schema: templateRouteSchemas.setDefaultTemplate, config: write }, async (req) =>
    collections.setDefaultTemplate(await scope(req, req.params.workspaceId), { ...req.body, collectionId: req.params.id }),
  );
};

/** The collection routes; handlers pin the workspace, call the service and reply. */
export const collectionsRoutes: FastifyPluginAsync<CollectionsRoutesOptions> = async (app, { collections, access }) => {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const scope = (req: Parameters<typeof requireActor>[0], workspaceId: Parameters<typeof access.scopeCtx>[1]) =>
    access.scopeCtx(requireActor(req), workspaceId);

  typed.post(
    `${BASE}/collections`,
    { schema: schemas.createCollection, config: { rateLimit: DB_RATE_LIMITS.schema } },
    async (req, reply) => {
      const created = await collections.create(await scope(req, req.params.workspaceId), req.body);
      return reply.code(201).send(created);
    },
  );

  typed.get(
    `${BASE}/collections/:id`,
    { schema: schemas.getCollection, config: { rateLimit: DB_RATE_LIMITS.read } },
    async (req) =>
      collections.get(await scope(req, req.params.workspaceId), {
        collectionId: req.params.id,
        ...(req.query.viewId === undefined ? {} : { viewId: req.query.viewId }),
      }),
  );

  typed.get(
    `${BASE}/collections`,
    { schema: schemas.listCollections, config: { rateLimit: DB_RATE_LIMITS.read } },
    async (req) => collections.list(await scope(req, req.params.workspaceId), req.query),
  );

  typed.patch(
    `${BASE}/collections/:id`,
    { schema: schemas.patchCollection, config: { rateLimit: DB_RATE_LIMITS.write } },
    async (req) =>
      collections.patch(await scope(req, req.params.workspaceId), {
        collectionId: req.params.id,
        description: req.body.description,
        descriptionHidden: req.body.descriptionHidden,
      }),
  );

  typed.post(
    `${BASE}/collections/:id/duplicate`,
    { schema: schemas.duplicateCollection, config: { rateLimit: DB_RATE_LIMITS.schema } },
    async (req, reply) => {
      const created = await collections.duplicate(await scope(req, req.params.workspaceId), {
        collectionId: req.params.id,
        forBlock: req.body.forBlock,
      });
      return reply.code(201).send(created);
    },
  );

  await app.register(templateRoutes, { collections, access });
};
