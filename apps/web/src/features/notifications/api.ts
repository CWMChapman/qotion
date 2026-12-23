import {
  ArchiveNotificationsResponse,
  MarkReadResponse,
  type NotificationId,
  NotificationItem,
  NotificationItemRead,
  NotificationList,
  NotificationListRead,
  type NotificationPrefs,
  NotificationPrefsResponse,
  type PageId,
  PushConfig,
  PushStatusResponse,
  type PushSubscribeRequest,
  PushSubscribeResponse,
  type PushUnsubscribeRequest,
  PushUnsubscribeResponse,
  WatchResponse,
  type WatchState,
} from "@tn/core/contracts";
import { api, requireOnline } from "../../common/api/index.ts";
import type { NotificationsContext, PushContext } from "./types.ts";

export interface ListNotificationsOptions {
  cursor?: string;
  limit?: number;
  unreadOnly?: boolean;
  archived?: boolean;
}

/** Exactly one of the three. */
export type ArchiveTarget = { ids: NotificationId[] } | { read: true } | { all: true };

export interface NotificationsApi {
  list(ctx: NotificationsContext, opts?: ListNotificationsOptions): Promise<NotificationList>;
  get(ctx: PushContext, notificationId: NotificationId): Promise<NotificationItem>;
  markRead(
    ctx: NotificationsContext,
    input: { ids?: NotificationId[]; all?: true },
    cmid: string,
  ): Promise<MarkReadResponse>;
  archive(ctx: NotificationsContext, target: ArchiveTarget, cmid: string): Promise<ArchiveNotificationsResponse>;
  getWatch(ctx: PushContext, pageId: PageId): Promise<WatchResponse>;
  putWatch(ctx: PushContext, pageId: PageId, state: WatchState): Promise<WatchResponse>;
  getPrefs(ctx: NotificationsContext): Promise<NotificationPrefsResponse>;
  putPrefs(
    ctx: NotificationsContext,
    prefs: NotificationPrefs,
    ifMatch?: number,
  ): Promise<NotificationPrefsResponse>;
  getPushConfig(ctx: PushContext): Promise<PushConfig>;
  getPushStatus(ctx: PushContext, endpoint: string): Promise<PushStatusResponse>;
  subscribePush(ctx: PushContext, body: PushSubscribeRequest): Promise<PushSubscribeResponse>;
  unsubscribePush(ctx: PushContext, body: PushUnsubscribeRequest): Promise<PushUnsubscribeResponse>;
}

const BASE = "/api/v1/notifications";

function buildListQuery(ctx: NotificationsContext, opts?: ListNotificationsOptions): string {
  const params = new URLSearchParams({ workspaceId: ctx.workspaceId });
  if (opts?.cursor !== undefined) params.set("cursor", opts.cursor);
  if (opts?.limit !== undefined) params.set("limit", String(opts.limit));
  if (opts?.unreadOnly === true) params.set("unreadOnly", "true");
  if (opts?.archived === true) params.set("archived", "true");
  // Opt in to invite notices; an old bundle leaves this out and never sees the new types (ADR 0013).
  params.set("inviteNotices", "true");
  return `${BASE}?${params.toString()}`;
}

export const notificationsApi: NotificationsApi = {
  list: (ctx, opts) =>
    api().client.get(buildListQuery(ctx, opts), NotificationListRead, {
      account: ctx.account,
      userId: ctx.userId,
    }),

  get: (ctx, notificationId) =>
    api().client.get(`${BASE}/${notificationId}?inviteNotices=true`, NotificationItemRead, {
      account: ctx.account,
      userId: ctx.userId,
    }),

  markRead: (ctx, input, cmid) =>
    requireOnline(
      api().gateway.mutate(
        {
          kind: "notifications.markRead",
          method: "POST",
          path: `${BASE}/read`,
          body: { workspaceId: ctx.workspaceId, ...input },
          account: ctx.account,
          userId: ctx.userId,
          workspaceId: ctx.workspaceId,
          clientMutationId: cmid,
        },
        MarkReadResponse,
      ),
    ),

  archive: (ctx, target, cmid) =>
    requireOnline(
      api().gateway.mutate(
        {
          kind: "notifications.archive",
          method: "POST",
          path: `${BASE}/archive`,
          body: { workspaceId: ctx.workspaceId, ...target },
          account: ctx.account,
          userId: ctx.userId,
          workspaceId: ctx.workspaceId,
          clientMutationId: cmid,
        },
        ArchiveNotificationsResponse,
      ),
    ),

  getWatch: (ctx, pageId) =>
    api().client.get(`${BASE}/watches/${pageId}`, WatchResponse, {
      account: ctx.account,
      userId: ctx.userId,
    }),

  putWatch: (ctx, pageId, state) =>
    api().client.send("PUT", `${BASE}/watches/${pageId}`, { state }, WatchResponse, {
      account: ctx.account,
      userId: ctx.userId,
    }),

  getPrefs: (ctx) =>
    api().client.get(
      `${BASE}/prefs?${new URLSearchParams({ workspaceId: ctx.workspaceId }).toString()}`,
      NotificationPrefsResponse,
      { account: ctx.account, userId: ctx.userId },
    ),

  putPrefs: (ctx, prefs, ifMatch) =>
    api().client.send(
      "PUT",
      `${BASE}/prefs`,
      { workspaceId: ctx.workspaceId, prefs },
      NotificationPrefsResponse,
      { account: ctx.account, userId: ctx.userId, ifMatch },
    ),

  getPushConfig: (ctx) =>
    api().client.get(`${BASE}/push/config`, PushConfig, {
      account: ctx.account,
      userId: ctx.userId,
    }),

  getPushStatus: (ctx, endpoint) =>
    api().client.get(
      `${BASE}/push/subscriptions/status?${new URLSearchParams({ endpoint }).toString()}`,
      PushStatusResponse,
      { account: ctx.account, userId: ctx.userId },
    ),

  subscribePush: (ctx, body) =>
    api().client.send("POST", `${BASE}/push/subscriptions`, body, PushSubscribeResponse, {
      account: ctx.account,
      userId: ctx.userId,
    }),

  unsubscribePush: (ctx, body) =>
    api().client.send("DELETE", `${BASE}/push/subscriptions`, body, PushUnsubscribeResponse, {
      account: ctx.account,
      userId: ctx.userId,
    }),
};
