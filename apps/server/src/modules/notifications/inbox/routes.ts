import {
  ArchiveNotificationsRequest,
  ArchiveNotificationsResponse,
  GetNotificationQuery,
  ListNotificationsQuery,
  MarkReadRequest,
  MarkReadResponse,
  NotificationIdParam,
  NotificationItem,
  NotificationList,
} from "@tn/core/contracts";
import type { FastifyInstance, FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import type { Db } from "../../../db/client.ts";
import { AppError } from "../../../errors.ts";
import { requireActor } from "../../../http/request-ctx.ts";
import { routeSchema } from "../../../http/route-doc.ts";
import type { WorkspaceAccess } from "../../workspaces/index.ts";
import { locateNotification } from "./repo.ts";
import type { InboxService } from "./service.ts";

export interface InboxPluginOptions {
  service: InboxService;
  access: Pick<WorkspaceAccess, "scopeCtx">;
  db: Pick<Db, "orm">;
}

const EX_NOTIFICATION = NotificationItem.parse({
  id: "01950000-0000-7000-8000-000000000c01",
  type: "comment",
  createdAt: "2026-12-09T11:00:00.000Z",
  readAt: null,
  workspaceSlug: "acme",
  actor: {
    kind: "user",
    id: "01950000-0000-7000-8000-000000000001",
    name: "Ada Lovelace",
    clientName: null,
  },
  page: {
    id: "01950000-0000-7000-8000-000000000030",
    title: "Roadmap",
  },
  blockId: null,
  threadId: "01950000-0000-7000-8000-000000000a01",
  commentId: "01950000-0000-7000-8000-000000000a02",
  excerpt: "Looks good to me",
  statusChange: null,
});

function registerListRoute(app: FastifyInstance, opts: InboxPluginOptions): void {
  app.withTypeProvider<ZodTypeProvider>().get(
    "/api/v1/notifications",
    {
      schema: routeSchema({
        operationId: "listNotifications",
        summary: "List notifications",
        description: "Returns a cursor-paginated page of the caller's notifications in a workspace.",
        tags: ["notifications"],
        auth: "session",
        querystring: ListNotificationsQuery,
        response: {
          status: 200,
          schema: NotificationList,
          description: "Page of notifications and unread count",
          example: { items: [EX_NOTIFICATION], nextCursor: null, unreadCount: 1 },
        },
        errors: ["VALIDATION_FAILED", "NOT_FOUND", "FORBIDDEN"],
      }),
    },
    async (req) => {
      const ctx = await opts.access.scopeCtx(requireActor(req), req.query.workspaceId);
      return opts.service.list(ctx, {
        workspaceId: ctx.workspaceId,
        cursor: req.query.cursor,
        limit: req.query.limit,
        unreadOnly: req.query.unreadOnly,
        archived: req.query.archived,
        inviteNotices: req.query.inviteNotices,
      });
    },
  );
}

function registerGetRoute(app: FastifyInstance, opts: InboxPluginOptions): void {
  app.withTypeProvider<ZodTypeProvider>().get(
    "/api/v1/notifications/:notificationId",
    {
      schema: routeSchema({
        operationId: "getNotification",
        summary: "Get notification",
        description: "Returns a single notification owned by the caller if still readable.",
        tags: ["notifications"],
        auth: "session",
        params: NotificationIdParam,
        querystring: GetNotificationQuery,
        response: {
          status: 200,
          schema: NotificationItem,
          description: "Notification item",
          example: EX_NOTIFICATION,
        },
        errors: ["NOT_FOUND", "FORBIDDEN"],
      }),
    },
    async (req) => {
      const actorCtx = requireActor(req);
      if (actorCtx.actor.kind !== "user") throw new AppError("FORBIDDEN");
      const located = await locateNotification(opts.db, {
        id: req.params.notificationId,
        userId: actorCtx.actor.userId,
      });
      if (located === null) throw new AppError("NOT_FOUND");
      const ctx = await opts.access.scopeCtx(actorCtx, located.workspaceId);
      return opts.service.getById(ctx, {
        workspaceId: ctx.workspaceId,
        notificationId: req.params.notificationId,
        inviteNotices: req.query.inviteNotices,
      });
    },
  );
}

function registerMarkReadRoute(app: FastifyInstance, opts: InboxPluginOptions): void {
  app.withTypeProvider<ZodTypeProvider>().post(
    "/api/v1/notifications/read",
    {
      schema: routeSchema({
        operationId: "markNotificationsRead",
        summary: "Mark notifications read",
        description: "Marks specific notification ids or all notifications in a workspace as read.",
        tags: ["notifications"],
        auth: "session",
        method: "POST",
        body: MarkReadRequest,
        response: {
          status: 200,
          schema: MarkReadResponse,
          description: "Updated unread count",
          example: { unreadCount: 0 },
        },
        errors: ["VALIDATION_FAILED", "NOT_FOUND", "FORBIDDEN"],
      }),
    },
    async (req) => {
      const ctx = await opts.access.scopeCtx(requireActor(req), req.body.workspaceId);
      return opts.service.markRead(ctx, {
        workspaceId: ctx.workspaceId,
        ids: req.body.ids,
        all: req.body.all,
      });
    },
  );
}

function registerArchiveRoute(app: FastifyInstance, opts: InboxPluginOptions): void {
  app.withTypeProvider<ZodTypeProvider>().post(
    "/api/v1/notifications/archive",
    {
      schema: routeSchema({
        operationId: "archiveNotifications",
        summary: "Archive notifications",
        description: "Moves specific notifications, the read ones, or all of a workspace out of the inbox.",
        tags: ["notifications"],
        auth: "session",
        method: "POST",
        body: ArchiveNotificationsRequest,
        response: {
          status: 200,
          schema: ArchiveNotificationsResponse,
          description: "Updated unread count",
          example: { unreadCount: 0 },
        },
        errors: ["VALIDATION_FAILED", "NOT_FOUND", "FORBIDDEN"],
      }),
    },
    async (req) => {
      const ctx = await opts.access.scopeCtx(requireActor(req), req.body.workspaceId);
      return opts.service.archive(ctx, {
        workspaceId: ctx.workspaceId,
        ids: req.body.ids,
        read: req.body.read,
        all: req.body.all,
      });
    },
  );
}

/** Notification inbox routes (`/api/v1/notifications`, `/:notificationId`, `/read`, `/archive`). */
export const inboxPlugin: FastifyPluginAsync<InboxPluginOptions> = async (app, opts) => {
  registerListRoute(app, opts);
  registerGetRoute(app, opts);
  registerMarkReadRoute(app, opts);
  registerArchiveRoute(app, opts);
};
