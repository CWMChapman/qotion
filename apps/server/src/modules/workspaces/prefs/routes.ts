import {
  DEFAULT_THEME,
  IF_MATCH_HEADER,
  IfMatchHeaders,
  LastWorkspaceResponse,
  PrefsResponse,
  PutLastWorkspaceRequest,
  PutPrefsRequest,
} from "@tn/core/contracts";
import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError } from "../../../errors.ts";
import { requireActor } from "../../../http/request-ctx.ts";
import { routeSchema } from "../../../http/route-doc.ts";
import type { PrefsService } from "./service.ts";

export interface PrefsRoutesOptions {
  service: PrefsService;
}

/** Shape is guaranteed by `IfMatchHeaders` (digits, optionally quoted); only the unsafe-integer case is left. */
function parseIfMatch(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const version = Number(raw.replaceAll('"', ""));
  if (!Number.isSafeInteger(version)) throw new AppError("VALIDATION_FAILED", "Invalid If-Match header");
  return version;
}

const PUT_LAST_WORKSPACE_SCHEMA = routeSchema({
  operationId: "putLastWorkspace",
  summary: "Record last-opened workspace",
  description:
    "Records the signed-in user's last-opened workspace. Returns 404 NOT_FOUND if the workspace does not exist or the user is not a member.",
  tags: ["prefs"],
  auth: "session",
  method: "PUT",
  body: PutLastWorkspaceRequest,
  response: {
    status: 200,
    schema: LastWorkspaceResponse,
    description: "Recorded last-opened workspace id",
    example: { workspaceId: "01950000-0000-7000-8000-000000000010" },
  },
  errors: ["NOT_FOUND"],
});

/** Per-user preferences routes (`/api/v1/me/prefs`). */
export const prefsRoutes: FastifyPluginAsync<PrefsRoutesOptions> = async (app, opts) => {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.get(
    "/api/v1/me/prefs",
    {
      schema: routeSchema({
        operationId: "getPrefs",
        summary: "Get user preferences",
        description: "Returns the signed-in user's theme preferences and optimistic concurrency version.",
        tags: ["prefs"],
        auth: "session",
        response: {
          status: 200,
          schema: PrefsResponse,
          description: "Current user preferences",
          example: { theme: DEFAULT_THEME, version: 0 },
        },
        errors: [],
      }),
    },
    async (req) => opts.service.get(requireActor(req)),
  );

  typed.put(
    "/api/v1/me/prefs",
    {
      schema: routeSchema({
        operationId: "putPrefs",
        summary: "Update user preferences",
        description:
          "Replaces the signed-in user's theme preferences. Pass If-Match with the current version for optimistic concurrency (returns 409 STALE_VERSION when stale).",
        tags: ["prefs"],
        auth: "session",
        method: "PUT",
        body: PutPrefsRequest,
        headers: IfMatchHeaders,
        response: {
          status: 200,
          schema: PrefsResponse,
          description: "Updated user preferences and new version",
          example: { theme: DEFAULT_THEME, version: 1 },
        },
        errors: ["STALE_VERSION"],
      }),
    },
    async (req) => {
      const ctx = requireActor(req);
      const ifMatch = parseIfMatch(req.headers[IF_MATCH_HEADER]);
      return opts.service.put(ctx, { theme: req.body.theme, ifMatch });
    },
  );

  typed.put(
    "/api/v1/me/last-workspace",
    { schema: PUT_LAST_WORKSPACE_SCHEMA },
    async (req) => opts.service.setLastWorkspace(requireActor(req), { workspaceId: req.body.workspaceId }),
  );
};
