import { z } from "zod";
import { NotificationItem, NotificationList, NotificationType } from "./notifications.ts";

// Reader schemas for the web client: a type this build does not know degrades to `unknown` instead of failing the
// whole list (team-notes-coding §5). Kept apart from notifications-invite.ts so neither file imports the other.

export const NotificationItemRead = NotificationItem.extend({ type: NotificationType.catch("unknown") }).meta({
  id: "NotificationItemRead",
  description: "One inbox entry as an old client parses it: an unknown type reads as `unknown`",
});
export type NotificationItemRead = z.infer<typeof NotificationItemRead>;

export const NotificationListRead = NotificationList.extend({ items: z.array(NotificationItemRead).max(50) }).meta({
  id: "NotificationListRead",
  description: "A page of the inbox as an old client parses it: unknown item types read as `unknown`",
});
export type NotificationListRead = z.infer<typeof NotificationListRead>;
