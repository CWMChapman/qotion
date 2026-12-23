import { randomUUID } from "node:crypto";
import { IF_MATCH_HEADER, IfMatchHeader } from "@tn/core/contracts";
import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError } from "../../../errors.ts";
import { requireActor } from "../../../http/request-ctx.ts";
import type { WorkspaceAccess } from "../../workspaces/index.ts";
import { DB_RATE_LIMITS } from "../schema/route-errors.ts";
import { propertyRouteSchemas as schemas } from "./route-schemas.ts";
import type { PropertyService } from "./service.ts";
import { createShownProperty, type ShowInViewsDeps } from "./show.ts";

export type PropertiesPluginOptions = {
  service: PropertyService;
  access: WorkspaceAccess;
} & ShowInViewsDeps;

const BASE = "/api/v1/workspaces/:workspaceId";

function parseIfMatch(raw: string | string[] | undefined): number | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== "string") throw new AppError("VALIDATION_FAILED", "Invalid If-Match header");
  const parsed = IfMatchHeader.safeParse(raw.replaceAll('"', ""));
  if (!parsed.success) throw new AppError("VALIDATION_FAILED", "Invalid If-Match header");
  return parsed.data;
}

export const propertiesPlugin: FastifyPluginAsync<PropertiesPluginOptions> = async (app, { service, access, collections, views }) => {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const scope = (req: Parameters<typeof requireActor>[0], workspaceId: Parameters<typeof access.scopeCtx>[1]) =>
    access.scopeCtx(requireActor(req), workspaceId);

  typed.post(
    `${BASE}/collections/:collectionId/properties`,
    { schema: schemas.createProperty, config: { rateLimit: DB_RATE_LIMITS.schema } },
    async (req, reply) => {
      const ctx = await scope(req, req.params.workspaceId);
      const { collectionId } = req.params;
      const { showInViews, ...body } = req.body;
      const input = { ...body, collectionId };
      const nextCtx = () => ({ ...ctx, clientMutationId: randomUUID() });
      const onShowError = (err: unknown) => req.log.warn({ err, collectionId }, "new property not added to views");
      const created =
        showInViews === false
          ? await service.create(ctx, input)
          : await createShownProperty({ properties: service, collections, views, onShowError }, { ctx, nextCtx }, input);
      return reply.code(201).send(created);
    },
  );

  typed.put(
    `${BASE}/properties/:propertyId`,
    { schema: schemas.putProperty, config: { rateLimit: DB_RATE_LIMITS.schema } },
    async (req) => {
      const ctx = await scope(req, req.params.workspaceId);
      const ifMatch = parseIfMatch(req.headers[IF_MATCH_HEADER]);
      return service.update(ctx, {
        ...req.body,
        propertyId: req.params.propertyId,
        ...(ifMatch === undefined ? {} : { ifMatch }),
      });
    },
  );

  typed.post(
    `${BASE}/properties/:propertyId/move`,
    { schema: schemas.moveProperty, config: { rateLimit: DB_RATE_LIMITS.schema } },
    async (req) =>
      service.move(await scope(req, req.params.workspaceId), { ...req.body, propertyId: req.params.propertyId }),
  );

  typed.delete(
    `${BASE}/properties/:propertyId`,
    { schema: schemas.deleteProperty, config: { rateLimit: DB_RATE_LIMITS.schema } },
    async (req) =>
      service.remove(await scope(req, req.params.workspaceId), {
        propertyId: req.params.propertyId,
      }),
  );
};
