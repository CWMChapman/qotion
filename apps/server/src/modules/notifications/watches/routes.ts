import {
  NotificationPageParam,
  PutWatchRequest,
  WatchResponse,
  type PageId,
} from "@tn/core/contracts";
import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError } from "../../../errors.ts";
import { requireActor } from "../../../http/request-ctx.ts";
import { routeSchema } from "../../../http/route-doc.ts";
import type { PageFacts } from "../../content/index.ts";
import type { WorkspaceAccess } from "../../workspaces/index.ts";
import type { WatchesService } from "./service.ts";

export interface WatchesPluginOptions {
  service: WatchesService;
  access: Pick<WorkspaceAccess, "scopeCtx">;
  pages: {
    getFacts(pageId: PageId): Promise<PageFacts | null>;
  };
}

async function scopeForPage(
  opts: WatchesPluginOptions,
  req: Parameters<typeof requireActor>[0],
  { pageId, allowTrashed = false }: { pageId: PageId; allowTrashed?: boolean },
) {
  const actorCtx = requireActor(req);
  const page = await opts.pages.getFacts(pageId);
  if (page === null || (!allowTrashed && page.trashedAt !== null)) {
    throw new AppError("NOT_FOUND");
  }
  return opts.access.scopeCtx(actorCtx, page.workspaceId);
}

/** Page watch/mute routes (`/api/v1/notifications/watches/:pageId`). */
export const watchesPlugin: FastifyPluginAsync<WatchesPluginOptions> = async (app, opts) => {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.get(
    "/api/v1/notifications/watches/:pageId",
    {
      schema: routeSchema({
        operationId: "getPageWatch",
        summary: "Get page watch state",
        description: "Returns the caller's watch state for a page and whether they are currently watching it.",
        tags: ["notifications"],
        auth: "session",
        params: NotificationPageParam,
        response: {
          status: 200,
          schema: WatchResponse,
          description: "Current watch state and effective watching boolean",
          example: { state: "default", watching: true },
        },
        errors: ["NOT_FOUND", "FORBIDDEN"],
      }),
    },
    async (req) => {
      // Reading the state of a trashed page is harmless; a 404 would only show up as a console error.
      const ctx = await scopeForPage(opts, req, { pageId: req.params.pageId, allowTrashed: true });
      return opts.service.get(ctx, { workspaceId: ctx.workspaceId, pageId: req.params.pageId });
    },
  );

  typed.put(
    "/api/v1/notifications/watches/:pageId",
    {
      schema: routeSchema({
        operationId: "putPageWatch",
        summary: "Set page watch state",
        description: "Watches, mutes, or resets to default the caller's notifications for a page.",
        tags: ["notifications"],
        auth: "session",
        method: "PUT",
        params: NotificationPageParam,
        body: PutWatchRequest,
        response: {
          status: 200,
          schema: WatchResponse,
          description: "Updated watch state and effective watching boolean",
          example: { state: "mute", watching: false },
        },
        errors: ["NOT_FOUND", "FORBIDDEN"],
      }),
    },
    async (req) => {
      const ctx = await scopeForPage(opts, req, { pageId: req.params.pageId });
      return opts.service.put(ctx, {
        workspaceId: ctx.workspaceId,
        pageId: req.params.pageId,
        state: req.body.state,
      });
    },
  );
};
