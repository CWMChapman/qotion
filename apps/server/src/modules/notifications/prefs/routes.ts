import {
  DEFAULT_NOTIFICATION_PREFS,
  IF_MATCH_HEADER,
  IfMatchHeaders,
  NotificationPrefsResponse,
  PutNotificationPrefsRequest,
  WorkspaceQuery,
} from "@tn/core/contracts";
import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError } from "../../../errors.ts";
import { requireActor } from "../../../http/request-ctx.ts";
import { routeSchema } from "../../../http/route-doc.ts";
import type { WorkspaceAccess } from "../../workspaces/index.ts";
import type { NotificationPrefsService } from "./service.ts";

export interface PrefsPluginOptions {
  service: NotificationPrefsService;
  access: Pick<WorkspaceAccess, "scopeCtx">;
}

function parseIfMatch(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const version = Number(raw.replaceAll('"', ""));
  if (!Number.isSafeInteger(version)) throw new AppError("VALIDATION_FAILED", "Invalid If-Match header");
  return version;
}

/** Notification preferences routes (`/api/v1/notifications/prefs`). */
export const prefsPlugin: FastifyPluginAsync<PrefsPluginOptions> = async (app, opts) => {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.get(
    "/api/v1/notifications/prefs",
    {
      schema: routeSchema({
        operationId: "getNotificationPrefs",
        summary: "Get notification preferences",
        description: "Returns the caller's notification preferences for a workspace and their version.",
        tags: ["notifications"],
        auth: "session",
        querystring: WorkspaceQuery,
        response: {
          status: 200,
          schema: NotificationPrefsResponse,
          description: "Current notification preferences (defaults at version 0 until saved)",
          example: { prefs: DEFAULT_NOTIFICATION_PREFS, version: 0 },
        },
        errors: ["NOT_FOUND", "FORBIDDEN"],
      }),
    },
    async (req) => {
      const ctx = await opts.access.scopeCtx(requireActor(req), req.query.workspaceId);
      return opts.service.get(ctx, { workspaceId: ctx.workspaceId });
    },
  );

  typed.put(
    "/api/v1/notifications/prefs",
    {
      schema: routeSchema({
        operationId: "putNotificationPrefs",
        summary: "Update notification preferences",
        description:
          "Replaces the caller's notification preferences for a workspace. Pass If-Match for optimistic concurrency (returns 409 STALE_VERSION when stale).",
        tags: ["notifications"],
        auth: "session",
        method: "PUT",
        body: PutNotificationPrefsRequest,
        headers: IfMatchHeaders,
        response: {
          status: 200,
          schema: NotificationPrefsResponse,
          description: "Updated notification preferences and new version",
          example: { prefs: DEFAULT_NOTIFICATION_PREFS, version: 1 },
        },
        errors: ["STALE_VERSION", "VALIDATION_FAILED", "NOT_FOUND", "FORBIDDEN"],
      }),
    },
    async (req) => {
      const ctx = await opts.access.scopeCtx(requireActor(req), req.body.workspaceId);
      const ifMatch = parseIfMatch(req.headers[IF_MATCH_HEADER]);
      return opts.service.put(ctx, { workspaceId: ctx.workspaceId, prefs: req.body.prefs, ifMatch });
    },
  );
};
