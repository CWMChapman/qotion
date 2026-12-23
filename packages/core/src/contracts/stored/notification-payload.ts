import { z } from "zod";
import { BlockAnchor } from "./comment-body.ts";
import { CommentId, InvitationId, MentionId, OptionId, PageId, PropertyId, TeamId, ThreadId, UserId, Uuid } from "../ids.ts";

// Ids only: titles, names and excerpts are resolved when the notification is read or sent.
const EX = {
  page: "01950000-0000-7000-8000-000000000030",
  thread: "01950000-0000-7000-8000-000000000a01",
  comment: "01950000-0000-7000-8000-000000000a02",
  mention: "01950000-0000-7000-8000-000000000a03",
  user: "01950000-0000-7000-8000-000000000001",
  property: "01950000-0000-7000-8000-000000000070",
  option: "01950000-0000-7000-8000-000000000072",
  activity: "01950000-0000-7000-8000-000000000b01",
  team: "01950000-0000-7000-8000-000000000020",
  invitation: "01950000-0000-7000-8000-000000000050",
} as const;

const MentionPayload = z
  .object({
    v: z.literal(1),
    type: z.literal("mention"),
    pageId: PageId,
    blockId: BlockAnchor.nullable(),
    commentId: CommentId.nullable(),
    threadId: ThreadId.nullable(),
    mentionId: MentionId,
    actorId: UserId.nullable(),
  })
  .meta({
    id: "MentionNotificationPayload",
    description: "Stored payload of a mention notification; `actorId` is null when the body author is unknown",
    examples: [{ v: 1, type: "mention", pageId: EX.page, blockId: null, commentId: EX.comment, threadId: EX.thread, mentionId: EX.mention, actorId: EX.user }],
  });

const CommentPayload = z
  .object({
    v: z.literal(1),
    type: z.literal("comment"),
    pageId: PageId,
    threadId: ThreadId,
    commentId: CommentId,
    blockId: BlockAnchor.nullable(),
    actorId: UserId,
    // A plain string so that a newer kind never invalidates a stored notification.
    anchorKind: z.string().optional(),
  })
  .meta({
    id: "CommentNotificationPayload",
    description: "Stored payload of a new-comment notification",
    examples: [{ v: 1, type: "comment", pageId: EX.page, threadId: EX.thread, commentId: EX.comment, blockId: "block-1", actorId: EX.user }],
  });

const StatusChangePayload = z
  .object({
    v: z.literal(1),
    type: z.literal("status_change"),
    pageId: PageId,
    propertyId: PropertyId,
    // v1 always stores null; the field stays nullable so a later version can fill it.
    fromOptionId: OptionId.nullable(),
    toOptionId: OptionId.nullable(),
    activityId: Uuid,
    actorId: UserId,
  })
  .meta({
    id: "StatusChangeNotificationPayload",
    description: "Stored payload of a status or select property change; `toOptionId` is null when cleared",
    examples: [{ v: 1, type: "status_change", pageId: EX.page, propertyId: EX.property, fromOptionId: null, toOptionId: EX.option, activityId: EX.activity, actorId: EX.user }],
  });

const PersonAssignedPayload = z
  .object({ v: z.literal(1), type: z.literal("person_assigned"), pageId: PageId, propertyId: PropertyId, actorId: UserId })
  .meta({
    id: "PersonAssignedNotificationPayload",
    description: "Stored payload of being added to a person property of a row",
    examples: [{ v: 1, type: "person_assigned", pageId: EX.page, propertyId: EX.property, actorId: EX.user }],
  });

// About a team, not a page. The recipient follows from the type: owners (request) or the affected member.
const TeamPayload = z
  .object({
    v: z.literal(1),
    type: z.enum(["team_join_request", "team_join_approved", "team_added"]),
    teamId: TeamId,
    // The requester of a join request, else whoever approved or added.
    actorId: UserId,
  })
  .meta({
    id: "TeamNotificationPayload",
    description: "Stored payload of a team join or access notification",
    examples: [{ v: 1, type: "team_join_request", teamId: EX.team, actorId: EX.user }],
  });

const RoleChangedPayload = z
  .object({
    v: z.literal(1),
    type: z.literal("role_changed"),
    teamId: TeamId,
    actorId: UserId,
    // The new team role.
    role: z.enum(["owner", "member"]),
  })
  .meta({
    id: "RoleChangedNotificationPayload",
    description: "Stored payload of a team role change notification",
    examples: [{ v: 1, type: "role_changed", teamId: EX.team, actorId: EX.user, role: "owner" }],
  });

// About an invitation the recipient sent. The invitee may be a non-member: render resolves name/email by id.
const InvitePayload = z
  .object({
    v: z.literal(1),
    type: z.enum(["invite_accepted", "invite_declined"]),
    invitationId: InvitationId,
    // The invitee who accepted or declined.
    actorId: UserId,
  })
  .meta({
    id: "InviteNotificationPayload",
    description: "Stored payload of an invitation accept/decline notice to the inviter",
    examples: [{ v: 1, type: "invite_accepted", invitationId: EX.invitation, actorId: EX.user }],
  });

export const NotificationPayload = z
  .discriminatedUnion("type", [MentionPayload, CommentPayload, StatusChangePayload, TeamPayload, RoleChangedPayload, PersonAssignedPayload, InvitePayload])
  .meta({
    id: "NotificationPayload",
    description: "Stored notification payload v1, discriminated by `type`; ids only",
    examples: [{ v: 1, type: "comment", pageId: EX.page, threadId: EX.thread, commentId: EX.comment, blockId: null, actorId: EX.user }],
  });
export type NotificationPayload = z.infer<typeof NotificationPayload>;

/** Validates a stored notification payload; throws on a missing `v`, an unknown version or an unknown type. */
export const parseNotificationPayload = (raw: unknown): NotificationPayload => NotificationPayload.parse(raw);
