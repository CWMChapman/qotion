import { z } from "zod";

// Invite notices (`invite_accepted`, `invite_declined`) are opt-in on the wire: an older web bundle's enum would
// reject the whole list, so only clients that send `inviteNotices=true` receive them (ADR 0013).

export const NotificationInvite = z
  .object({
    name: z.string().max(200).meta({ description: "Display name of the invitee; a non-member is resolved by id" }),
    email: z.string().max(320).meta({ description: "Email address the invitation was addressed to" }),
  })
  .meta({
    id: "NotificationInvite",
    description: "Set on `invite_accepted` / `invite_declined`: who answered the recipient's invitation",
    examples: [{ name: "Ada Lovelace", email: "ada@example.test" }],
  });
export type NotificationInvite = z.infer<typeof NotificationInvite>;

export const GetNotificationQuery = z
  .object({ inviteNotices: z.stringbool().optional().meta({ description: "Include invite notices (default false); an old bundle never asks" }) })
  .meta({
    description: "Query of the single-notification route: whether invite notices may be returned",
    examples: [{ inviteNotices: true }],
  });
export type GetNotificationQuery = z.infer<typeof GetNotificationQuery>;
