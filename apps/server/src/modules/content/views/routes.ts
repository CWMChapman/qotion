import { IF_MATCH_HEADER } from "@tn/core/contracts";
import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError } from "../../../errors.ts";
import { requireActor } from "../../../http/request-ctx.ts";
import type { WorkspaceAccess } from "../../workspaces/index.ts";
import { DB_RATE_LIMITS } from "../schema/route-errors.ts";
import { viewRouteSchemas as schemas } from "./route-schemas.ts";
import type { ViewService } from "./service.ts";

export type ViewsPluginOptions = { views: ViewService; access: WorkspaceAccess };

const BASE = "/api/v1/workspaces/:workspaceId";

function parseIfMatch(raw: string | string[] | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const version = typeof raw === "string" && /^\d{1,9}$/.test(raw) ? Number(raw) : Number.NaN;
  if (Number.isNaN(version)) throw new AppError("VALIDATION_FAILED", "Invalid If-Match header");
  return version;
}

/** Routes 11–14 of the databases API: create, replace, move, and delete views. */
export const viewsPlugin: FastifyPluginAsync<ViewsPluginOptions> = async (app, { views, access }) => {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const scope = (req: Parameters<typeof requireActor>[0], workspaceId: Parameters<typeof access.scopeCtx>[1]) =>
    access.scopeCtx(requireActor(req), workspaceId);

  typed.post(
    `${BASE}/collections/:id/views`,
    { schema: schemas.createView, config: { rateLimit: DB_RATE_LIMITS.schema } },
    async (req, reply) => {
      const created = await views.create(await scope(req, req.params.workspaceId), {
        ...req.body,
        collectionId: req.params.id,
      });
      return reply.code(201).send(created);
    },
  );

  typed.put(
    `${BASE}/views/:id`,
    { schema: schemas.putView, config: { rateLimit: DB_RATE_LIMITS.write } },
    async (req) => {
      const ctx = await scope(req, req.params.workspaceId);
      const ifMatch = parseIfMatch(req.headers[IF_MATCH_HEADER]);
      return views.update(ctx, {
        ...req.body,
        id: req.params.id,
        ...(ifMatch === undefined ? {} : { ifMatch }),
      });
    },
  );

  typed.post(
    `${BASE}/views/:id/move`,
    { schema: schemas.moveView, config: { rateLimit: DB_RATE_LIMITS.write } },
    async (req) =>
      views.move(await scope(req, req.params.workspaceId), { ...req.body, id: req.params.id }),
  );

  typed.delete(
    `${BASE}/views/:id`,
    { schema: schemas.deleteView, config: { rateLimit: DB_RATE_LIMITS.schema } },
    async (req) =>
      views.remove(await scope(req, req.params.workspaceId), { id: req.params.id }),
  );

  typed.post(
    `${BASE}/views/:id/duplicate`,
    { schema: schemas.duplicateView, config: { rateLimit: DB_RATE_LIMITS.schema } },
    async (req, reply) => {
      const created = await views.duplicate(await scope(req, req.params.workspaceId), { id: req.params.id });
      return reply.code(201).send(created);
    },
  );
};
