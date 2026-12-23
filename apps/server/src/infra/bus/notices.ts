import {
  NOTICE_READ_IDS_MAX,
  NotificationId,
  UserId,
  WorkspaceId,
} from "@tn/core/contracts";
import { z } from "zod";
import type { NoticeBusMessage } from "./port.ts";

const NoticeReadIds = z.union([z.array(NotificationId).max(NOTICE_READ_IDS_MAX), z.literal("all")]);
const UnreadCount = z.number().int().min(0);

/** Builds a `notification.created` bus notice from a persisted notification row. */
export function noticeCreated(n: {
  id: NotificationId | string;
  workspaceId: WorkspaceId | string;
  userId: UserId | string;
}): NoticeBusMessage {
  return {
    kind: "notice",
    workspaceId: WorkspaceId.parse(n.workspaceId),
    recipientUserId: UserId.parse(n.userId),
    notice: "notification.created",
    notificationId: NotificationId.parse(n.id),
  };
}

/** Builds a `notification.read` bus notice for the given recipient in a workspace. */
export function noticeRead(input: {
  workspaceId: WorkspaceId;
  userId: UserId;
  ids: readonly NotificationId[] | "all";
  unreadCount: number;
}): NoticeBusMessage {
  return {
    kind: "notice",
    workspaceId: WorkspaceId.parse(input.workspaceId),
    recipientUserId: UserId.parse(input.userId),
    notice: "notification.read",
    ids: NoticeReadIds.parse(input.ids),
    unreadCount: UnreadCount.parse(input.unreadCount),
  };
}

/** Builds a `favorites.changed` bus notice for the given user in a workspace. */
export function noticeFavoritesChanged(input: {
  workspaceId: WorkspaceId | string;
  userId: UserId | string;
}): NoticeBusMessage {
  return {
    kind: "notice",
    workspaceId: WorkspaceId.parse(input.workspaceId),
    recipientUserId: UserId.parse(input.userId),
    notice: "favorites.changed",
  };
}

/** Builds a `workspace.updated` bus notice, for everyone connected to the workspace. */
export function noticeWorkspaceUpdated(workspaceId: WorkspaceId): NoticeBusMessage {
  return { kind: "notice", workspaceId: WorkspaceId.parse(workspaceId), notice: "workspace.updated" };
}

/** Builds a `notification.removed` bus notice: the recipient's inbox changed (see `WsNoticeRemoved`). */
export function noticeRemoved(input: {
  workspaceId: WorkspaceId;
  userId: UserId;
  ids: readonly NotificationId[];
  unreadCount: number;
}): NoticeBusMessage {
  return {
    kind: "notice",
    workspaceId: WorkspaceId.parse(input.workspaceId),
    recipientUserId: UserId.parse(input.userId),
    notice: "notification.removed",
    ids: z.array(NotificationId).max(NOTICE_READ_IDS_MAX).parse(input.ids),
    unreadCount: UnreadCount.parse(input.unreadCount),
  };
}
