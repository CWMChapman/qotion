import { MentionableQuery, MentionableResponse } from "@tn/core/contracts";
import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError } from "../../../errors.ts";
import { requireActor, type RateLimitConfig } from "../../../http/request-ctx.ts";
import { routeSchema } from "../../../http/route-doc.ts";
import type { WorkspaceAccess } from "../../workspaces/index.ts";
import { createMentionableService, type MentionableDeps } from "./service.ts";

export type MentionablePluginOptions = Omit<MentionableDeps, "workspaces"> & {
  workspaces: Pick<WorkspaceAccess, "accessFacts" | "scopeCtx">;
};

export const MENTIONABLE_RATE_LIMIT: RateLimitConfig = {
  bucket: "mentionable",
  max: 120,
  windowMs: 60_000,
  keyBy: "user",
};

const USER_ID = "01950000-0000-7000-8000-000000000001";

const listMentionableSchema = routeSchema({
  operationId: "listMentionableUsers",
  summary: "List mentionable users for a page",
  description:
    "Returns up to 20 workspace members whose name matches `q` (case-insensitive substring) and who can read the page. " +
    "A page in another workspace or a private team the caller cannot read answers 404.",
  tags: ["comments"],
  auth: "session",
  querystring: MentionableQuery,
  response: {
    status: 200,
    schema: MentionableResponse,
    description: "Up to 20 matching page readers",
    example: { users: [{ id: USER_ID, name: "Ada Lovelace", image: null }] },
  },
  errors: ["NOT_FOUND", "FORBIDDEN"],
});

/** Full-path mentionable route (registered with no prefix). */
export const mentionablePlugin: FastifyPluginAsync<MentionablePluginOptions> = async (app, deps) => {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const service = createMentionableService(deps);

  typed.get(
    "/api/v1/comments/mentionable",
    { schema: listMentionableSchema, config: { rateLimit: MENTIONABLE_RATE_LIMIT } },
    async (req) => {
      const page = await deps.pages.getFacts(req.query.pageId);
      if (page === null) throw new AppError("NOT_FOUND");
      const ctx = await deps.workspaces.scopeCtx(requireActor(req), page.workspaceId);
      return service.list(ctx, req.query);
    },
  );
};
