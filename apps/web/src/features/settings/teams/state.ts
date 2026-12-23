import type {
  JoinTeamResponse,
  Member,
  TeamId,
  TeamJoinRequest,
  TeamListItem,
  TeamMember,
  TeamRole,
  UserId,
  WorkspaceRole,
} from "@tn/core/contracts";
import { ApiError } from "../../../common/api/index.ts";

export interface TeamsState {
  teams: readonly TeamListItem[];
  workspaceMembers: readonly Member[];
  myWorkspaceRole: WorkspaceRole | null;
  selectedTeamId: TeamId | null;
  membersByTeam: Readonly<Record<string, readonly TeamMember[]>>;
  requestsByTeam: Readonly<Record<string, readonly TeamJoinRequest[]>>;
  loading: boolean;
  detailsLoading: boolean;
  error: string | null;
}

export function initialTeamsState(): TeamsState {
  return {
    teams: [],
    workspaceMembers: [],
    myWorkspaceRole: null,
    selectedTeamId: null,
    membersByTeam: {},
    requestsByTeam: {},
    loading: false,
    detailsLoading: false,
    error: null,
  };
}

export function canManageTeam(team: TeamListItem, wsRole: WorkspaceRole | null): boolean {
  return team.myRole === "owner" || wsRole === "owner" || wsRole === "admin";
}

export function toTeamsErrorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return "Teamspace request failed";
}

export function applyJoinOutcome(
  teams: readonly TeamListItem[],
  teamId: TeamId,
  status: JoinTeamResponse["status"],
): TeamListItem[] {
  return teams.map((team) => {
    if (team.id !== teamId) return team;
    if (status === "joined") {
      return { ...team, myRole: "member" as const, memberCount: team.memberCount + 1, requested: false };
    }
    return { ...team, requested: true };
  });
}

export function applyAddedMember(
  state: TeamsState,
  input: { teamId: TeamId; member: TeamMember; selfUserId: UserId },
): Partial<TeamsState> {
  const prev = state.membersByTeam[input.teamId] ?? [];
  const exists = prev.some((m) => m.userId === input.member.userId);
  const nextMembers = exists
    ? prev.map((m) => (m.userId === input.member.userId ? input.member : m))
    : [...prev, input.member];
  const nextTeams = state.teams.map((t) => {
    if (t.id !== input.teamId) return t;
    return {
      ...t,
      memberCount: exists ? t.memberCount : t.memberCount + 1,
      myRole: input.member.userId === input.selfUserId ? input.member.role : t.myRole,
    };
  });
  return {
    teams: nextTeams,
    membersByTeam: { ...state.membersByTeam, [input.teamId]: nextMembers },
  };
}

export function applyUpdatedMemberRole(
  state: TeamsState,
  input: { teamId: TeamId; member: TeamMember; selfUserId: UserId },
): Partial<TeamsState> {
  const prev = state.membersByTeam[input.teamId] ?? [];
  const nextMembers = prev.map((m) => (m.userId === input.member.userId ? input.member : m));
  const nextTeams =
    input.member.userId === input.selfUserId
      ? state.teams.map((t) => (t.id === input.teamId ? { ...t, myRole: input.member.role } : t))
      : state.teams;
  return {
    teams: nextTeams,
    membersByTeam: { ...state.membersByTeam, [input.teamId]: nextMembers },
  };
}

export function applyRemovedMember(
  state: TeamsState,
  input: { teamId: TeamId; userId: UserId; selfUserId: UserId },
): Partial<TeamsState> {
  const prev = state.membersByTeam[input.teamId] ?? [];
  const nextMembers = prev.filter((m) => m.userId !== input.userId);
  const removedSelf = input.userId === input.selfUserId;
  const nextTeams = state.teams
    .map((t) => {
      if (t.id !== input.teamId) return t;
      return { ...t, memberCount: Math.max(0, t.memberCount - 1), myRole: removedSelf ? null : t.myRole };
    })
    .filter((t) => !(removedSelf && t.id === input.teamId && t.visibility === "private"));
  const selectedTeamId =
    removedSelf && state.selectedTeamId === input.teamId && !nextTeams.some((t) => t.id === input.teamId)
      ? null
      : state.selectedTeamId;
  return {
    teams: nextTeams,
    selectedTeamId,
    membersByTeam: { ...state.membersByTeam, [input.teamId]: nextMembers },
  };
}

export function applyApprovedRequest(
  state: TeamsState,
  input: { teamId: TeamId; userId: UserId },
): Partial<TeamsState> {
  const prevReqs = state.requestsByTeam[input.teamId] ?? [];
  const approved = prevReqs.find((r) => r.userId === input.userId);
  const nextReqs = prevReqs.filter((r) => r.userId !== input.userId);
  const prevMembers = state.membersByTeam[input.teamId];
  let nextMembersByTeam = state.membersByTeam;
  if (prevMembers !== undefined && approved !== undefined && !prevMembers.some((m) => m.userId === input.userId)) {
    const added: TeamMember = { userId: approved.userId, name: approved.name, image: approved.image, role: "member" };
    nextMembersByTeam = { ...state.membersByTeam, [input.teamId]: [...prevMembers, added] };
  }
  const nextTeams = state.teams.map((t) =>
    t.id === input.teamId ? { ...t, memberCount: t.memberCount + 1 } : t,
  );
  return {
    teams: nextTeams,
    membersByTeam: nextMembersByTeam,
    requestsByTeam: { ...state.requestsByTeam, [input.teamId]: nextReqs },
  };
}

export type TeamMemberRoleInput = { teamId: TeamId; userId: UserId; role: TeamRole };

/** A deleted teamspace leaves the list, its cached members/requests and the selection. */
export function applyRemovedTeam(state: TeamsState, teamId: TeamId): Partial<TeamsState> {
  const membersByTeam = Object.fromEntries(Object.entries(state.membersByTeam).filter(([id]) => id !== teamId));
  const requestsByTeam = Object.fromEntries(Object.entries(state.requestsByTeam).filter(([id]) => id !== teamId));
  return {
    teams: state.teams.filter((team) => team.id !== teamId),
    selectedTeamId: state.selectedTeamId === teamId ? null : state.selectedTeamId,
    membersByTeam,
    requestsByTeam,
  };
}
