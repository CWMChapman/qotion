import { IF_MATCH_HEADER } from "@tn/core/contracts";
import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError } from "../../../errors.ts";
import { requireActor } from "../../../http/request-ctx.ts";
import type { WorkspaceAccess } from "../../workspaces/index.ts";
import type { BlockMoveService } from "../docs/move/move-blocks.ts";
import { blockRouteSchemas, pageRouteSchemas as schemas } from "./route-schemas.ts";
import type { PageService } from "./service.ts";

export type PagesRoutesOptions = { pages: PageService; access: WorkspaceAccess; blocks?: BlockMoveService };

const BASE = "/api/v1/workspaces/:workspaceId";

function parseIfMatch(raw: string | string[] | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const version = typeof raw === "string" && /^\d{1,9}$/.test(raw) ? Number(raw) : Number.NaN;
  if (Number.isNaN(version)) throw new AppError("VALIDATION_FAILED", "Invalid If-Match header");
  return version;
}

/** The page, trash and block-move routes; handlers pin the workspace, call the service and reply. */
export const pagesRoutes: FastifyPluginAsync<PagesRoutesOptions> = async (app, { pages, access, blocks }) => {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const scope = (req: Parameters<typeof requireActor>[0], workspaceId: Parameters<typeof access.scopeCtx>[1]) =>
    access.scopeCtx(requireActor(req), workspaceId);

  typed.get(`${BASE}/pages/tree`, { schema: schemas.getPageTree }, async (req) =>
    pages.getTree(await scope(req, req.params.workspaceId), undefined),
  );

  typed.post(`${BASE}/pages`, { schema: schemas.createPage }, async (req, reply) => {
    const created = await pages.create(await scope(req, req.params.workspaceId), req.body);
    return reply.code(201).send(created);
  });

  typed.get(`${BASE}/pages/:pageId`, { schema: schemas.getPage }, async (req) =>
    pages.get(await scope(req, req.params.workspaceId), { pageId: req.params.pageId }),
  );

  typed.patch(`${BASE}/pages/:pageId`, { schema: schemas.patchPage }, async (req) => {
    const ctx = await scope(req, req.params.workspaceId);
    const ifMatch = parseIfMatch(req.headers[IF_MATCH_HEADER]);
    return pages.patch(ctx, { ...req.body, pageId: req.params.pageId, ...(ifMatch === undefined ? {} : { ifMatch }) });
  });

  typed.post(`${BASE}/pages/:pageId/move`, { schema: schemas.movePage }, async (req) =>
    pages.move(await scope(req, req.params.workspaceId), { ...req.body, pageId: req.params.pageId }),
  );

  // Absent where no collab server runs (route tests of the page ops).
  if (blocks !== undefined) {
    typed.post(`${BASE}/pages/:pageId/blocks/move`, { schema: blockRouteSchemas.moveBlocks }, async (req) =>
      blocks.moveBlocks(await scope(req, req.params.workspaceId), { ...req.body, pageId: req.params.pageId }),
    );
  }

  typed.post(`${BASE}/pages/:pageId/trash`, { schema: schemas.trashPage }, async (req) =>
    pages.trash(await scope(req, req.params.workspaceId), { pageId: req.params.pageId }),
  );

  typed.post(`${BASE}/pages/:pageId/restore`, { schema: schemas.restorePage }, async (req) =>
    pages.restore(await scope(req, req.params.workspaceId), { pageId: req.params.pageId }),
  );

  typed.delete(`${BASE}/pages/:pageId`, { schema: schemas.deletePageForever }, async (req) =>
    pages.deleteForever(await scope(req, req.params.workspaceId), { pageId: req.params.pageId }),
  );

  typed.get(`${BASE}/trash`, { schema: schemas.listTrash }, async (req) =>
    pages.listTrash(await scope(req, req.params.workspaceId), req.query),
  );

  typed.post(`${BASE}/pages/:pageId/duplicate`, { schema: schemas.duplicatePage }, async (req, reply) => {
    const created = await pages.duplicate(await scope(req, req.params.workspaceId), {
      ...req.body,
      pageId: req.params.pageId,
    });
    return reply.code(201).send(created);
  });
};
