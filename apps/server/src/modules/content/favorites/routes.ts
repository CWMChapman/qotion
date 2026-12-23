import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { requireActor } from "../../../http/request-ctx.ts";
import type { WorkspaceAccess } from "../../workspaces/index.ts";
import { favoriteRouteSchemas as schemas } from "./route-schemas.ts";
import type { FavoritesService } from "./service.ts";

export type FavoritesRoutesOptions = { favorites: FavoritesService; access: WorkspaceAccess };

const BASE = "/api/v1/workspaces/:workspaceId";

/** The four favorites routes; handlers pin the workspace, call the service and reply. */
export const favoritesRoutes: FastifyPluginAsync<FavoritesRoutesOptions> = async (app, { favorites, access }) => {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const scope = (req: Parameters<typeof requireActor>[0], workspaceId: Parameters<typeof access.scopeCtx>[1]) =>
    access.scopeCtx(requireActor(req), workspaceId);

  typed.get(`${BASE}/favorites`, { schema: schemas.listFavorites }, async (req) =>
    favorites.list(await scope(req, req.params.workspaceId), undefined),
  );

  typed.put(`${BASE}/favorites/:pageId`, { schema: schemas.addFavorite }, async (req) =>
    favorites.add(await scope(req, req.params.workspaceId), { pageId: req.params.pageId }),
  );

  typed.delete(`${BASE}/favorites/:pageId`, { schema: schemas.removeFavorite }, async (req) =>
    favorites.remove(await scope(req, req.params.workspaceId), { pageId: req.params.pageId }),
  );

  typed.patch(`${BASE}/favorites/reorder`, { schema: schemas.reorderFavorite }, async (req) =>
    favorites.reorder(await scope(req, req.params.workspaceId), req.body),
  );
};
