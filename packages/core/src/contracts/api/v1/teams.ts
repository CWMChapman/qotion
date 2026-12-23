import { z } from "zod";
import { TeamId, UserId } from "../../ids.ts";
import { Instant } from "../../stored/date.ts";
import { TeamKind, TeamRole, TeamVisibility } from "../../stored/tenancy.ts";

const EXAMPLE_TEAM = {
  id: "01950000-0000-7000-8000-000000000021",
  name: "Design",
  icon: "🎨",
  visibility: "closed" as const,
  kind: "team" as const,
  memberCount: 3,
  myRole: null,
  requested: true,
  isDefault: false,
};
const EXAMPLE_MEMBER = {
  userId: "01950000-0000-7000-8000-000000000002",
  name: "Grace Hopper",
  image: null,
  role: "member" as const,
};

const Name = z.string().min(1).max(80);
const Icon = z.string().max(8);

// Named TeamListItem (not TeamSummary): `TeamSummary` is the workspace summary embedded in WorkspaceDetail.
export const TeamListItem = z
  .object({
    id: TeamId,
    name: z.string(),
    icon: z.string().nullable(),
    visibility: TeamVisibility,
    kind: TeamKind,
    memberCount: z.number().int().min(0),
    myRole: TeamRole.nullable(),
    requested: z.boolean(),
    // Output-only: the default "General" teamspace cannot be deleted.
    isDefault: z.boolean().optional(),
  })
  .meta({
    id: "TeamListItem",
    description: "A teamspace the caller can read, with member count, the caller's role and any pending join request",
    examples: [EXAMPLE_TEAM],
  });
export type TeamListItem = z.infer<typeof TeamListItem>;

export const TeamMember = z
  .object({ userId: UserId, name: z.string(), image: z.string().nullable(), role: TeamRole })
  .meta({ id: "TeamMember", description: "A member of a teamspace", examples: [EXAMPLE_MEMBER] });
export type TeamMember = z.infer<typeof TeamMember>;

export const ListTeamsResponse = z
  .object({ teams: z.array(TeamListItem) })
  .meta({ id: "ListTeamsResponse", description: "Teamspaces visible to the caller", examples: [{ teams: [EXAMPLE_TEAM] }] });
export type ListTeamsResponse = z.infer<typeof ListTeamsResponse>;

export const CreateTeamRequest = z
  .strictObject({ name: Name, icon: Icon.optional(), visibility: TeamVisibility })
  .meta({
    id: "CreateTeamRequest",
    description: "Create a teamspace; the caller becomes its owner",
    examples: [{ name: "Design", icon: "🎨", visibility: "closed" }],
  });
export type CreateTeamRequest = z.infer<typeof CreateTeamRequest>;

export const TeamResponse = z
  .object({ team: TeamListItem })
  .meta({ id: "TeamResponse", description: "One teamspace", examples: [{ team: EXAMPLE_TEAM }] });
export type TeamResponse = z.infer<typeof TeamResponse>;

export const UpdateTeamRequest = z
  .strictObject({ name: Name.optional(), icon: Icon.nullable().optional(), visibility: TeamVisibility.optional() })
  .meta({
    id: "UpdateTeamRequest",
    description: "Rename a teamspace, change its icon (null clears it) or its visibility",
    examples: [{ visibility: "private" }],
  });
export type UpdateTeamRequest = z.infer<typeof UpdateTeamRequest>;

export const DeleteTeamRequest = z
  .discriminatedUnion("pages", [
    z.strictObject({ pages: z.literal("move"), targetTeamId: TeamId }),
    z.strictObject({ pages: z.literal("trash") }),
  ])
  .meta({
    id: "DeleteTeamRequest",
    description: "Delete a teamspace: move its pages to another teamspace, or send them to the caller's Trash",
    examples: [{ pages: "trash" }, { pages: "move", targetTeamId: "01950000-0000-7000-8000-000000000021" }],
  });
export type DeleteTeamRequest = z.infer<typeof DeleteTeamRequest>;

export const ListTeamMembersResponse = z
  .object({ members: z.array(TeamMember) })
  .meta({ id: "ListTeamMembersResponse", description: "Members of a teamspace", examples: [{ members: [EXAMPLE_MEMBER] }] });
export type ListTeamMembersResponse = z.infer<typeof ListTeamMembersResponse>;

export const AddTeamMemberRequest = z
  .strictObject({ userId: UserId, role: TeamRole })
  .meta({
    id: "AddTeamMemberRequest",
    description: "Add a workspace member to a teamspace",
    examples: [{ userId: EXAMPLE_MEMBER.userId, role: "member" }],
  });
export type AddTeamMemberRequest = z.infer<typeof AddTeamMemberRequest>;

export const TeamMemberResponse = z
  .object({ member: TeamMember })
  .meta({ id: "TeamMemberResponse", description: "One teamspace member", examples: [{ member: EXAMPLE_MEMBER }] });
export type TeamMemberResponse = z.infer<typeof TeamMemberResponse>;

export const UpdateTeamMemberRoleRequest = z
  .strictObject({ role: TeamRole })
  .meta({ id: "UpdateTeamMemberRoleRequest", description: "Set a teamspace member's role", examples: [{ role: "owner" }] });
export type UpdateTeamMemberRoleRequest = z.infer<typeof UpdateTeamMemberRoleRequest>;

export const JoinTeamStatus = z
  .enum(["joined", "requested"])
  .meta({ id: "JoinTeamStatus", description: "`joined` for an open team, `requested` for a closed one" });
export type JoinTeamStatus = z.infer<typeof JoinTeamStatus>;

export const JoinTeamResponse = z
  .object({ status: JoinTeamStatus })
  .meta({ id: "JoinTeamResponse", description: "Outcome of joining a teamspace", examples: [{ status: "requested" }] });
export type JoinTeamResponse = z.infer<typeof JoinTeamResponse>;

export const TeamJoinRequest = z
  .object({ userId: UserId, name: z.string(), image: z.string().nullable(), createdAt: Instant })
  .meta({
    id: "TeamJoinRequest",
    description: "A pending request to join a closed teamspace",
    examples: [{ userId: EXAMPLE_MEMBER.userId, name: "Grace Hopper", image: null, createdAt: "2026-12-09T11:00:00.000Z" }],
  });
export type TeamJoinRequest = z.infer<typeof TeamJoinRequest>;

export const ListTeamJoinRequestsResponse = z
  .object({ requests: z.array(TeamJoinRequest) })
  .meta({
    id: "ListTeamJoinRequestsResponse",
    description: "Pending join requests of a closed teamspace",
    examples: [{ requests: [{ userId: EXAMPLE_MEMBER.userId, name: "Grace Hopper", image: null, createdAt: "2026-12-09T11:00:00.000Z" }] }],
  });
export type ListTeamJoinRequestsResponse = z.infer<typeof ListTeamJoinRequestsResponse>;
