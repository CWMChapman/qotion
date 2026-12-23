import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { requireActor, type RateLimitConfig } from "../../../http/request-ctx.ts";
import type { PagesPort } from "../../content/index.ts";
import type { WorkspaceAccess } from "../../workspaces/index.ts";
import type { DbRead } from "./queries.ts";
import { commentRouteSchemas as schemas } from "./route-schemas.ts";
import { createCommentScope } from "./scope.ts";
import type { CommentsService } from "./service.ts";

export type CommentsPluginOptions = {
  service: CommentsService;
  access: WorkspaceAccess;
  pages: Pick<PagesPort, "getFacts">;
  db: DbRead;
};

export const COMMENTS_RATE_LIMIT: RateLimitConfig = {
  bucket: "comments",
  max: 60,
  windowMs: 60_000,
  keyBy: "user",
};

/** Full-path comments routes (registered with no prefix). */
export const commentsPlugin: FastifyPluginAsync<CommentsPluginOptions> = async (app, { service, access, pages, db }) => {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const scope = createCommentScope({ db, access, pages });

  typed.get("/api/v1/comments", { schema: schemas.listThreads }, async (req) =>
    service.listThreads(await scope.page(requireActor(req), req.query.pageId), req.query),
  );

  typed.post(
    "/api/v1/comments/threads",
    { schema: schemas.createThread, config: { rateLimit: COMMENTS_RATE_LIMIT } },
    async (req, reply) => {
      const created = await service.createThread(await scope.page(requireActor(req), req.body.pageId), req.body);
      return reply.code(201).send(created);
    },
  );

  typed.post(
    "/api/v1/comments/anchors/heal",
    { schema: schemas.healAnchors, config: { rateLimit: COMMENTS_RATE_LIMIT } },
    async (req) => service.healAnchors(await scope.page(requireActor(req), req.body.pageId), req.body),
  );

  typed.post(
    "/api/v1/comments/threads/:threadId/replies",
    { schema: schemas.createReply, config: { rateLimit: COMMENTS_RATE_LIMIT } },
    async (req, reply) => {
      const created = await service.reply(await scope.thread(requireActor(req), req.params.threadId), {
        threadId: req.params.threadId,
        ...req.body,
      });
      return reply.code(201).send(created);
    },
  );

  typed.post(
    "/api/v1/comments/threads/:threadId/resolve",
    { schema: schemas.resolveThread, config: { rateLimit: COMMENTS_RATE_LIMIT } },
    async (req) =>
      service.resolveThread(await scope.thread(requireActor(req), req.params.threadId), {
        threadId: req.params.threadId,
        ...req.body,
      }),
  );

  typed.patch(
    "/api/v1/comments/:commentId",
    { schema: schemas.updateComment, config: { rateLimit: COMMENTS_RATE_LIMIT } },
    async (req) =>
      service.updateComment(await scope.comment(requireActor(req), req.params.commentId), {
        commentId: req.params.commentId,
        ...req.body,
      }),
  );

  typed.delete(
    "/api/v1/comments/:commentId",
    { schema: schemas.deleteComment, config: { rateLimit: COMMENTS_RATE_LIMIT } },
    async (req, reply) => {
      await service.deleteComment(await scope.comment(requireActor(req), req.params.commentId), {
        commentId: req.params.commentId,
      });
      return reply.code(204).send();
    },
  );
};
