import { z } from "zod";
import { CommentId, NotificationId, PageId, PushSubscriptionId, TeamId, ThreadId, UserId, WorkspaceId } from "../../ids.ts";
import { Instant } from "../../stored/date.ts";
import { BlockAnchor } from "../../stored/comment-body.ts";
import { NotificationPrefs } from "../../stored/notification-prefs.ts";
import { NotificationAssignment } from "./notifications-assignment.ts";
import { NotificationInvite } from "./notifications-invite.ts";

const EX = {
  workspace: "01950000-0000-7000-8000-000000000010",
  user: "01950000-0000-7000-8000-000000000001",
  page: "01950000-0000-7000-8000-000000000030",
  thread: "01950000-0000-7000-8000-000000000a01",
  comment: "01950000-0000-7000-8000-000000000a02",
  notification: "01950000-0000-7000-8000-000000000c01",
  subscription: "01950000-0000-7000-8000-000000000d01",
  at: "2026-12-09T11:00:00.000Z",
} as const;

export const NOTIFICATIONS_LIMIT_MAX = 50;
export const NOTIFICATIONS_LIMIT_DEFAULT = 20;
export const MARK_READ_IDS_MAX = 100;
export const PUSH_ENDPOINT_MAX = 1_024;
export const PUSH_LABEL_MAX = 64;

const WorkspaceIdField = WorkspaceId.meta({ description: "The workspace the notifications belong to" });

// Path and query schemas are inlined into the OpenAPI spec (no registry id), like the other params.
export const NotificationIdParam = z
  .object({ notificationId: NotificationId.meta({ description: "Id of the notification" }) })
  .meta({ description: "Path parameter: a notification id", examples: [{ notificationId: EX.notification }] });
export type NotificationIdParam = z.infer<typeof NotificationIdParam>;

export const ListNotificationsQuery = z
  .object({
    workspaceId: WorkspaceIdField,
    cursor: z.string().min(1).max(512).optional().meta({ description: "Opaque cursor from the previous page's nextCursor" }),
    limit: z.coerce.number().int().min(1).max(NOTIFICATIONS_LIMIT_MAX).optional().meta({ description: "Page size, 1 to 50 (default 20)" }),
    unreadOnly: z.stringbool().optional().meta({ description: "Only unread notifications (default false)" }),
    archived: z.stringbool().optional().meta({ description: "List the archived notifications instead of the inbox (default false)" }),
    inviteNotices: z.stringbool().optional().meta({ description: "Include invite notices (default false); an old bundle never asks" }),
  })
  .meta({ description: "Query of the inbox list: workspace, cursor paging, unread and archived filters, and opt-in invite notices", examples: [{ workspaceId: EX.workspace, limit: 20, unreadOnly: true }] });
export type ListNotificationsQuery = z.infer<typeof ListNotificationsQuery>;

export const WorkspaceQuery = z
  .object({ workspaceId: WorkspaceIdField })
  .meta({ description: "Query naming the workspace a personal setting belongs to", examples: [{ workspaceId: EX.workspace }] });
export type WorkspaceQuery = z.infer<typeof WorkspaceQuery>;

export const NotificationPageParam = z
  .object({ pageId: PageId.meta({ description: "The page being watched or muted" }) })
  .meta({ description: "Path parameter: a page id", examples: [{ pageId: EX.page }] });
export type NotificationPageParam = z.infer<typeof NotificationPageParam>;

// `unknown` is the reader fallback: a newer server may add types (team-notes-coding §5).
export const NotificationType = z
  .enum(["mention", "comment", "status_change", "team_join_request", "team_join_approved", "team_added", "role_changed", "unknown", "person_assigned", "invite_accepted", "invite_declined"])
  .meta({ id: "NotificationType", description: "What the notification is about; clients render `unknown` as unsupported", examples: ["mention"] });
export type NotificationType = z.infer<typeof NotificationType>;

export const NotificationActor = z
  .object({
    kind: z.enum(["user", "agent"]),
    id: UserId,
    name: z.string().max(200),
    clientName: z.string().max(200).nullable().meta({ description: "The connected client for an agent, else null" }),
  })
  .meta({
    id: "NotificationActor",
    description: "Who caused the notification",
    examples: [{ kind: "user", id: EX.user, name: "Ada Lovelace", clientName: null }],
  });
export type NotificationActor = z.infer<typeof NotificationActor>;

const NOTIFICATION_EXAMPLE = {
  id: EX.notification,
  type: "comment",
  createdAt: EX.at,
  readAt: null,
  workspaceSlug: "acme",
  actor: { kind: "user", id: EX.user, name: "Ada Lovelace", clientName: null },
  page: { id: EX.page, title: "Roadmap" },
  blockId: null,
  threadId: EX.thread,
  commentId: EX.comment,
  excerpt: "Looks good to me",
  statusChange: null,
} as const;

export const NotificationItem = z
  .object({
    id: NotificationId,
    type: NotificationType,
    createdAt: Instant,
    readAt: Instant.nullable(),
    workspaceSlug: z.string().max(128),
    actor: NotificationActor.nullable(),
    page: z.object({ id: PageId, title: z.string().max(2_000) }).nullable().meta({ description: "Null for notices about a team" }),
    team: z
      .object({ id: TeamId, name: z.string().max(200), role: z.enum(["owner", "member"]).nullable() })
      .nullable()
      .optional()
      .meta({ description: "Set for team notices; `role` is the new team role of `role_changed`" }),
    blockId: BlockAnchor.nullable(),
    threadId: ThreadId.nullable(),
    commentId: CommentId.nullable(),
    excerpt: z.string().max(200).nullable().meta({ description: "Plain-text excerpt, at most 200 characters" }),
    statusChange: z
      .object({ propertyName: z.string().max(200), from: z.null(), to: z.string().max(200).nullable() })
      .nullable()
      .meta({ description: "Set for `status_change`: the property and the new option name (`from` is always null in v1)" }),
    assignment: NotificationAssignment.nullable().optional(),
    invite: NotificationInvite.nullable()
      .optional()
      .meta({ description: "Set for invite notices: who answered the recipient's invitation" }),
  })
  .meta({
    id: "NotificationItem",
    description: "One inbox entry, resolved at read time from ids after the access check",
    examples: [NOTIFICATION_EXAMPLE],
  });
export type NotificationItem = z.infer<typeof NotificationItem>;

export const NotificationList = z
  .object({ items: z.array(NotificationItem).max(NOTIFICATIONS_LIMIT_MAX), nextCursor: z.string().nullable(), unreadCount: z.number().int().min(0) })
  .meta({
    id: "NotificationList",
    description: "A page of the inbox, newest first, with the unread total of the workspace",
    examples: [{ items: [NOTIFICATION_EXAMPLE], nextCursor: null, unreadCount: 1 }],
  });
export type NotificationList = z.infer<typeof NotificationList>;

export const MarkReadRequest = z
  .strictObject({
    workspaceId: WorkspaceIdField,
    ids: z.array(NotificationId).min(1).max(MARK_READ_IDS_MAX).optional().meta({ description: "Notifications to mark read (at most 100); foreign ids are ignored" }),
    all: z.literal(true).optional().meta({ description: "Mark every notification of the workspace read" }),
  })
  .refine((body) => body.ids !== undefined || body.all === true, { message: "Send ids or all: true" })
  .meta({
    id: "MarkReadRequest",
    description: "Mark notifications read: a list of ids or everything",
    examples: [{ workspaceId: EX.workspace, ids: [EX.notification] }, { workspaceId: EX.workspace, all: true }],
  });
export type MarkReadRequest = z.infer<typeof MarkReadRequest>;

export const MarkReadResponse = z
  .object({ unreadCount: z.number().int().min(0) })
  .meta({ id: "MarkReadResponse", description: "Unread count of the workspace after marking read", examples: [{ unreadCount: 0 }] });
export type MarkReadResponse = z.infer<typeof MarkReadResponse>;

export const ArchiveNotificationsRequest = z
  .strictObject({
    workspaceId: WorkspaceIdField,
    ids: z.array(NotificationId).min(1).max(MARK_READ_IDS_MAX).optional().meta({ description: "Notifications to archive (at most 100); foreign ids are ignored" }),
    read: z.literal(true).optional().meta({ description: "Archive every read notification of the workspace" }),
    all: z.literal(true).optional().meta({ description: "Archive every notification of the workspace" }),
  })
  .refine((body) => [body.ids, body.read, body.all].filter((v) => v !== undefined).length === 1, { message: "Send exactly one of ids, read: true or all: true" })
  .meta({
    id: "ArchiveNotificationsRequest",
    description: "Archive notifications: a list of ids, the read ones, or everything (exactly one)",
    examples: [{ workspaceId: EX.workspace, ids: [EX.notification] }, { workspaceId: EX.workspace, read: true }, { workspaceId: EX.workspace, all: true }],
  });
export type ArchiveNotificationsRequest = z.infer<typeof ArchiveNotificationsRequest>;

export const ArchiveNotificationsResponse = z
  .object({ unreadCount: z.number().int().min(0) })
  .meta({ id: "ArchiveNotificationsResponse", description: "Unread count of the workspace after archiving", examples: [{ unreadCount: 0 }] });
export type ArchiveNotificationsResponse = z.infer<typeof ArchiveNotificationsResponse>;

export const NotificationPrefsResponse = z
  .object({ prefs: NotificationPrefs, version: z.number().int().min(0) })
  .meta({
    id: "NotificationPrefsResponse",
    description: "The caller's notification preferences for a workspace and their version (defaults at version 0 until saved)",
    examples: [{ prefs: { v: 1, muted: false, push: "all", email: "mentions", digest: false, zone: "UTC" }, version: 1 }],
  });
export type NotificationPrefsResponse = z.infer<typeof NotificationPrefsResponse>;

export const PutNotificationPrefsRequest = z
  .strictObject({ workspaceId: WorkspaceIdField, prefs: NotificationPrefs })
  .meta({
    id: "PutNotificationPrefsRequest",
    description: "Replace the caller's notification preferences; send If-Match: <version> to reject a stale write",
    examples: [{ workspaceId: EX.workspace, prefs: { v: 1, muted: false, push: "all", email: "mentions", digest: true, zone: "Asia/Kolkata" } }],
  });
export type PutNotificationPrefsRequest = z.infer<typeof PutNotificationPrefsRequest>;

export const WatchState = z
  .enum(["watch", "mute", "default"])
  .meta({ id: "WatchState", description: "How the caller follows a page: watch, mute, or the default rules", examples: ["watch"] });
export type WatchState = z.infer<typeof WatchState>;

export const WatchResponse = z
  .object({ state: WatchState, watching: z.boolean().meta({ description: "Whether the caller currently gets this page's notifications" }) })
  .meta({ id: "WatchResponse", description: "The caller's watch state of a page", examples: [{ state: "default", watching: true }] });
export type WatchResponse = z.infer<typeof WatchResponse>;

export const PutWatchRequest = z
  .strictObject({ state: WatchState })
  .meta({ id: "PutWatchRequest", description: "Watch, mute or reset a page", examples: [{ state: "mute" }] });
export type PutWatchRequest = z.infer<typeof PutWatchRequest>;

export const PushConfig = z
  .object({ enabled: z.boolean(), vapidPublicKey: z.string().max(256).nullable() })
  .meta({
    id: "PushConfig",
    description: "Whether Web Push is configured on this server and the public key a browser subscribes with",
    examples: [{ enabled: true, vapidPublicKey: "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U" }],
  });
export type PushConfig = z.infer<typeof PushConfig>;

// 65 raw bytes (uncompressed P-256 point) and 16 raw bytes, base64url without padding.
const P256DH_CHARS = 87;
const AUTH_CHARS = 22;

export const PushSubscribeRequest = z
  .strictObject({
    endpoint: z.url().max(PUSH_ENDPOINT_MAX).meta({ description: "The push service URL; only known push services over https are accepted" }),
    keys: z.strictObject({
      p256dh: z.string().regex(new RegExp(`^[A-Za-z0-9_-]{${P256DH_CHARS}}$`)).meta({ description: "Subscription public key, base64url of 65 bytes" }),
      auth: z.string().regex(new RegExp(`^[A-Za-z0-9_-]{${AUTH_CHARS}}$`)).meta({ description: "Subscription auth secret, base64url of 16 bytes" }),
    }),
    label: z.string().max(PUSH_LABEL_MAX).optional().meta({ description: "A device label shown in settings, at most 64 characters" }),
  })
  .meta({
    id: "PushSubscribeRequest",
    description: "Register this browser for Web Push; at most 2 subscriptions per session and 20 per user are kept",
    examples: [
      {
        endpoint: "https://fcm.googleapis.com/fcm/send/abc123",
        keys: { p256dh: "B".repeat(P256DH_CHARS), auth: "a".repeat(AUTH_CHARS) },
        label: "Firefox on laptop",
      },
    ],
  });
export type PushSubscribeRequest = z.infer<typeof PushSubscribeRequest>;

export const PushSubscribeResponse = z
  .object({ id: PushSubscriptionId })
  .meta({ id: "PushSubscribeResponse", description: "The stored push subscription", examples: [{ id: EX.subscription }] });
export type PushSubscribeResponse = z.infer<typeof PushSubscribeResponse>;

export const PushUnsubscribeRequest = z
  .strictObject({ endpoint: z.url().max(PUSH_ENDPOINT_MAX).meta({ description: "The push service URL to remove for the caller" }) })
  .meta({
    id: "PushUnsubscribeRequest",
    description: "Remove the caller's subscription for an endpoint; unknown endpoints succeed",
    examples: [{ endpoint: "https://fcm.googleapis.com/fcm/send/abc123" }],
  });
export type PushUnsubscribeRequest = z.infer<typeof PushUnsubscribeRequest>;

export const PushUnsubscribeResponse = z
  .object({ remaining: z.number().int().min(0).meta({ description: "Other users' subscriptions still using this endpoint" }) })
  .meta({
    id: "PushUnsubscribeResponse",
    description: "Only when `remaining` is 0 may the browser drop its own push subscription",
    examples: [{ remaining: 0 }],
  });
export type PushUnsubscribeResponse = z.infer<typeof PushUnsubscribeResponse>;

export const PushStatusQuery = z
  .object({ endpoint: z.url().max(PUSH_ENDPOINT_MAX).meta({ description: "The push service URL to check for the caller" }) })
  .meta({
    description: "Query whether the caller has an active push subscription for an endpoint",
    examples: [{ endpoint: "https://fcm.googleapis.com/fcm/send/abc123" }],
  });
export type PushStatusQuery = z.infer<typeof PushStatusQuery>;

export const PushStatusResponse = z
  .object({ subscribed: z.boolean().meta({ description: "True when the caller has a stored subscription for this endpoint" }) })
  .meta({
    id: "PushStatusResponse",
    description: "Whether the caller's account is subscribed on the given endpoint",
    examples: [{ subscribed: true }],
  });
export type PushStatusResponse = z.infer<typeof PushStatusResponse>;
