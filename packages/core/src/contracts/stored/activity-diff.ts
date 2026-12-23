import { z } from "zod";
import { InvitationId, TeamId, UserId } from "../ids.ts";
import { TeamRole, TeamVisibility, WorkspaceRole } from "./tenancy.ts";

// Versioned `activity.diff` shapes for the members verbs. Strict objects on purpose: a diff never
// holds a token, nonce or full invitee email, so an unexpected key is a bug, not data to carry along.
// Stored forever: never widen a v1 shape; a change is a new `v` plus a new fixture.

const EXAMPLE_USER = "01950000-0000-7000-8000-000000000001";
const EXAMPLE_TEAM = "01950000-0000-7000-8000-000000000020";
const EXAMPLE_INVITATION = "01950000-0000-7000-8000-000000000050";

interface DiffMeta {
  id: string;
  description: string;
  example: unknown;
}
const diff = <T extends z.ZodRawShape>(meta: DiffMeta, shape: T) =>
  z.strictObject({ v: z.literal(1), ...shape }).meta({ id: meta.id, description: meta.description, examples: [meta.example] });

const InviteRoleField = z.enum(["admin", "member"]);
const InviteModeField = z.enum(["strict", "any"]);

export const WorkspaceChangedDiffV1 = diff(
  { id: "WorkspaceChangedDiffV1", description: "Diff of workspace.created / workspace.updated: which fields changed", example: { v: 1, changed: ["name"] } },
  { changed: z.array(z.enum(["name", "icon"])) },
);
export const InvitationCreatedDiffV1 = diff(
  { id: "InvitationCreatedDiffV1", description: "Diff of invitation.created: never the token, nonce or the full email", example: {
    v: 1,
    invitationId: EXAMPLE_INVITATION,
    role: "member",
    mode: "strict",
    emailHint: "j***@example.com",
    teamIds: [EXAMPLE_TEAM],
    emailSent: true,
  } },
  {
    invitationId: InvitationId,
    role: InviteRoleField,
    mode: InviteModeField,
    emailHint: z.string().nullable(),
    teamIds: z.array(TeamId),
    emailSent: z.boolean(),
  },
);
export const InvitationRevokedDiffV1 = diff(
  { id: "InvitationRevokedDiffV1", description: "Diff of invitation.revoked", example: { v: 1, invitationId: EXAMPLE_INVITATION, reason: "manual" } },
  { invitationId: InvitationId, reason: z.enum(["manual", "inviter_removed", "inviter_demoted"]) },
);
export const InvitationAcceptedDiffV1 = diff(
  { id: "InvitationAcceptedDiffV1", description: "Diff of invitation.accepted", example: { v: 1, invitationId: EXAMPLE_INVITATION, userId: EXAMPLE_USER, role: "member" } },
  { invitationId: InvitationId, userId: UserId, role: InviteRoleField },
);
export const InvitationDeclinedDiffV1 = diff(
  { id: "InvitationDeclinedDiffV1", description: "Diff of invitation.declined", example: { v: 1, invitationId: EXAMPLE_INVITATION, userId: EXAMPLE_USER } },
  { invitationId: InvitationId, userId: UserId },
);
export const MemberRoleChangedDiffV1 = diff(
  { id: "MemberRoleChangedDiffV1", description: "Diff of member.role_changed", example: { v: 1, userId: EXAMPLE_USER, from: "member", to: "admin" } },
  { userId: UserId, from: WorkspaceRole, to: WorkspaceRole },
);
export const MemberRemovedDiffV1 = diff(
  { id: "MemberRemovedDiffV1", description: "Diff of member.removed / member.left", example: { v: 1, userId: EXAMPLE_USER } },
  { userId: UserId },
);
export const TeamChangedDiffV1 = diff(
  { id: "TeamChangedDiffV1", description: "Diff of team.created / team.updated: which fields changed, and the visibility when it is part of it", example: { v: 1, teamId: EXAMPLE_TEAM, changed: ["visibility"], visibility: "closed" } },
  { teamId: TeamId, changed: z.array(z.enum(["name", "icon", "visibility"])), visibility: TeamVisibility.optional() },
);
export const TeamMemberDiffV1 = diff(
  { id: "TeamMemberDiffV1", description: "Diff of team.member_added / team.member_removed / team.member_left", example: { v: 1, teamId: EXAMPLE_TEAM, userId: EXAMPLE_USER, role: "member" } },
  { teamId: TeamId, userId: UserId, role: TeamRole.optional() },
);
export const TeamMemberRoleChangedDiffV1 = diff(
  { id: "TeamMemberRoleChangedDiffV1", description: "Diff of team.member_role_changed", example: { v: 1, teamId: EXAMPLE_TEAM, userId: EXAMPLE_USER, from: "member", to: "owner" } },
  { teamId: TeamId, userId: UserId, from: TeamRole, to: TeamRole },
);
export const TeamUserDiffV1 = diff(
  { id: "TeamUserDiffV1", description: "Diff of team.joined / team.join_requested / team.request_approved / team.request_denied", example: { v: 1, teamId: EXAMPLE_TEAM, userId: EXAMPLE_USER } },
  { teamId: TeamId, userId: UserId },
);

// Only an imported comment has a diff; every other comment.created row keeps `diff` null.
export const CommentCreatedDiffV1 = diff(
  { id: "CommentCreatedDiffV1", description: "Diff of comment.created when imported", example: { v: 1, imported: true } },
  { imported: z.literal(true) },
);

export const WorkspaceDeletedDiffV1 = diff(
  { id: "WorkspaceDeletedDiffV1", description: "Diff of workspace.deleted: how many members lost access", example: { v: 1, memberCount: 3 } },
  { memberCount: z.number().int().min(0) },
);
export const TeamDeletedDiffV1 = diff(
  { id: "TeamDeletedDiffV1", description: "Diff of team.deleted: where the pages went and how many", example: { v: 1, teamId: EXAMPLE_TEAM, pages: "trash", targetTeamId: null, pageCount: 2 } },
  { teamId: TeamId, pages: z.enum(["move", "trash"]), targetTeamId: TeamId.nullable(), pageCount: z.number().int().min(0) },
);

/** verb -> diff schema, for every verb that has a versioned diff. */
export const ACTIVITY_DIFF_SCHEMAS = {
  "workspace.created": WorkspaceChangedDiffV1,
  "workspace.updated": WorkspaceChangedDiffV1,
  "workspace.deleted": WorkspaceDeletedDiffV1,
  "invitation.created": InvitationCreatedDiffV1,
  "invitation.revoked": InvitationRevokedDiffV1,
  "invitation.accepted": InvitationAcceptedDiffV1,
  "invitation.declined": InvitationDeclinedDiffV1,
  "member.role_changed": MemberRoleChangedDiffV1,
  "member.removed": MemberRemovedDiffV1,
  "member.left": MemberRemovedDiffV1,
  "team.created": TeamChangedDiffV1,
  "team.updated": TeamChangedDiffV1,
  "team.deleted": TeamDeletedDiffV1,
  "team.member_added": TeamMemberDiffV1,
  "team.member_removed": TeamMemberDiffV1,
  "team.member_left": TeamMemberDiffV1,
  "team.member_role_changed": TeamMemberRoleChangedDiffV1,
  "team.joined": TeamUserDiffV1,
  "team.join_requested": TeamUserDiffV1,
  "team.request_approved": TeamUserDiffV1,
  "team.request_denied": TeamUserDiffV1,
  "comment.created": CommentCreatedDiffV1,
} as const;

export type ActivityDiffVerb = keyof typeof ACTIVITY_DIFF_SCHEMAS;
export type ActivityDiff<V extends ActivityDiffVerb = ActivityDiffVerb> = z.infer<(typeof ACTIVITY_DIFF_SCHEMAS)[V]>;

export const isActivityDiffVerb = (verb: string): verb is ActivityDiffVerb => Object.hasOwn(ACTIVITY_DIFF_SCHEMAS, verb);

export const ACTIVITY_DIFF_VERBS: readonly ActivityDiffVerb[] = Object.keys(ACTIVITY_DIFF_SCHEMAS).filter(isActivityDiffVerb);

/** Validates the diff of a members verb; throws on an unknown verb or a diff that does not parse. */
export function parseActivityDiff<V extends ActivityDiffVerb>(verb: V, raw: unknown): ActivityDiff<V>;
export function parseActivityDiff(verb: string, raw: unknown): ActivityDiff;
export function parseActivityDiff(verb: string, raw: unknown): ActivityDiff {
  if (!isActivityDiffVerb(verb)) throw new TypeError(`Unknown activity diff verb "${verb}"`);
  return ACTIVITY_DIFF_SCHEMAS[verb].parse(raw);
}
