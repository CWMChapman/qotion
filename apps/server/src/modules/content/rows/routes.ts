import { IF_MATCH_HEADER } from "@tn/core/contracts";
import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError } from "../../../errors.ts";
import { requireActor } from "../../../http/request-ctx.ts";
import type { WorkspaceAccess } from "../../workspaces/index.ts";
import { DB_RATE_LIMITS } from "../schema/route-errors.ts";
import { rowRouteSchemas as schemas } from "./route-schemas.ts";
import type { RowService } from "./service.ts";

export type RowsPluginOptions = { rows: RowService; access: WorkspaceAccess };

const BASE = "/api/v1/workspaces/:workspaceId";
const ROW_BODY_LIMIT = 262_144;

function parseIfMatch(raw: string | string[] | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const bare = typeof raw === "string" ? raw.replace(/^"|"$/g, "") : "";
  const version = /^\d{1,15}$/.test(bare) ? Number(bare) : Number.NaN;
  if (Number.isNaN(version)) throw new AppError("VALIDATION_FAILED", "Invalid If-Match header");
  return version;
}

/** Routes 5–7 of the databases API: list rows, create a row, patch row values. */
export const rowsPlugin: FastifyPluginAsync<RowsPluginOptions> = async (app, { rows, access }) => {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const scope = (req: Parameters<typeof requireActor>[0], workspaceId: Parameters<typeof access.scopeCtx>[1]) =>
    access.scopeCtx(requireActor(req), workspaceId);

  typed.get(
    `${BASE}/collections/:id/rows`,
    { schema: schemas.listRows, config: { rateLimit: DB_RATE_LIMITS.read } },
    async (req) =>
      rows.list(await scope(req, req.params.workspaceId), {
        ...req.query,
        collectionId: req.params.id,
      }),
  );

  typed.get(
    `${BASE}/collections/:id/row-refs`,
    { schema: schemas.rowRefs, config: { rateLimit: DB_RATE_LIMITS.read } },
    async (req) => rows.refs(await scope(req, req.params.workspaceId), { ...req.query, collectionId: req.params.id }),
  );

  typed.post(
    `${BASE}/collections/:id/rows`,
    { schema: schemas.createRow, config: { rateLimit: DB_RATE_LIMITS.write }, bodyLimit: ROW_BODY_LIMIT },
    async (req, reply) => {
      const created = await rows.create(await scope(req, req.params.workspaceId), {
        ...req.body,
        collectionId: req.params.id,
      });
      return reply.code(201).send(created);
    },
  );

  typed.patch(
    `${BASE}/rows/:id`,
    { schema: schemas.patchRow, config: { rateLimit: DB_RATE_LIMITS.write }, bodyLimit: ROW_BODY_LIMIT },
    async (req) => {
      const ctx = await scope(req, req.params.workspaceId);
      const ifMatch = parseIfMatch(req.headers[IF_MATCH_HEADER]);
      return rows.patch(ctx, {
        ...req.body,
        rowId: req.params.id,
        ...(ifMatch === undefined ? {} : { ifMatch }),
      });
    },
  );
};
