import { MeResponse, UpdateMeRequest } from "@tn/core/contracts";
import type { FastifyInstance, FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { routeSchema } from "../../../http/route-doc.ts";
import type { Auth } from "../../../infra/auth/port.ts";
import { publicUser, toWebHeaders } from "../http-adapters.ts";
import { pinnedAccount } from "../pinned.ts";
import type { ProfileService } from "../service.ts";

export interface ProfileRoutesOptions {
  auth: Auth;
  profile: ProfileService;
}

const EXAMPLE_USER = { id: "01950000-0000-7000-8000-000000000001", email: "ada@example.com", name: "Ada Lovelace", image: null };

/** Same bucket and budget as the other user-keyed writes (`DB_RATE_LIMITS.write`), stated here so this module does not import `content`. */
const PROFILE_WRITE_LIMIT = { bucket: "db-write", max: 600, windowMs: 60_000, keyBy: "user" } as const;

function updateMeRoute(app: FastifyInstance, auth: Auth, profile: ProfileService): void {
  app.withTypeProvider<ZodTypeProvider>().patch(
    "/api/v1/me",
    {
      config: { rateLimit: PROFILE_WRITE_LIMIT },
      schema: routeSchema({
        operationId: "updateMe",
        summary: "Update the signed-in user's display name",
        description:
          "Sets the display name of the pinned account after trimming it (1 to 80 characters). Only the user row " +
          "changes: no event is emitted, and member lists read the live name. Other fields are rejected.",
        tags: ["me"],
        auth: "session",
        method: "PATCH",
        body: UpdateMeRequest,
        response: {
          status: 200,
          schema: MeResponse,
          description: "The pinned user after the update",
          example: { user: EXAMPLE_USER, accountIndex: 0 },
        },
        errors: ["NOT_FOUND"],
      }),
    },
    async (req) => {
      const { index, userId } = pinnedAccount(req);
      // Same session check as GET /me: a revoked or foreign pin fails before anything is written.
      const resolved = await auth.resolveSession(toWebHeaders(req.headers), index, userId);
      const updated = await profile.updateName(userId, req.body);
      return { user: publicUser(updated), accountIndex: resolved.accountIndex };
    },
  );
}

/** The PATCH /api/v1/me route, kept beside routes.ts so that file stays under its size limit. */
export function profileRoutes(opts: ProfileRoutesOptions): FastifyPluginAsync {
  return async (app) => {
    updateMeRoute(app, opts.auth, opts.profile);
  };
}
