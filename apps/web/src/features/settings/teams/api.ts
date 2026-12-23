import {
  type AddTeamMemberRequest,
  type CreateTeamRequest,
  type DeleteTeamRequest,
  JoinTeamResponse,
  ListMembersResponse,
  ListTeamJoinRequestsResponse,
  ListTeamMembersResponse,
  ListTeamsResponse,
  type Member,
  type TeamId,
  type TeamJoinRequest,
  type TeamListItem,
  type TeamMember,
  TeamMemberResponse,
  TeamResponse,
  type TeamRole,
  type UpdateTeamMemberRoleRequest,
  type UpdateTeamRequest,
  type UserId,
  type WorkspaceId,
} from "@tn/core/contracts";
import { api, type ResponseSchema } from "../../../common/api/index.ts";

export interface TeamsContext {
  account: number;
  userId: UserId;
  workspaceId: WorkspaceId;
}

const EmptyResponse: ResponseSchema<void> = {
  parse: () => undefined,
};

export interface TeamsApi {
  listTeams(ctx: TeamsContext): Promise<readonly TeamListItem[]>;
  createTeam(ctx: TeamsContext, input: CreateTeamRequest): Promise<TeamListItem>;
  updateTeam(ctx: TeamsContext, input: { teamId: TeamId; patch: UpdateTeamRequest }): Promise<TeamListItem>;
  removeTeam(ctx: TeamsContext, input: { teamId: TeamId; body: DeleteTeamRequest }): Promise<void>;
  listWorkspaceMembers(ctx: TeamsContext): Promise<readonly Member[]>;
  listTeamMembers(ctx: TeamsContext, teamId: TeamId): Promise<readonly TeamMember[]>;
  addTeamMember(ctx: TeamsContext, input: { teamId: TeamId; body: AddTeamMemberRequest }): Promise<TeamMember>;
  updateTeamMemberRole(
    ctx: TeamsContext,
    input: { teamId: TeamId; userId: UserId; role: TeamRole },
  ): Promise<TeamMember>;
  removeTeamMember(ctx: TeamsContext, input: { teamId: TeamId; userId: UserId }): Promise<void>;
  joinTeam(ctx: TeamsContext, teamId: TeamId): Promise<JoinTeamResponse>;
  listJoinRequests(ctx: TeamsContext, teamId: TeamId): Promise<readonly TeamJoinRequest[]>;
  approveJoinRequest(ctx: TeamsContext, input: { teamId: TeamId; userId: UserId }): Promise<void>;
  denyJoinRequest(ctx: TeamsContext, input: { teamId: TeamId; userId: UserId }): Promise<void>;
}

function sendOpts(ctx: TeamsContext) {
  return { account: ctx.account, userId: ctx.userId };
}

function teamBase(ctx: TeamsContext, teamId: TeamId): string {
  return `/api/v1/workspaces/${ctx.workspaceId}/teams/${teamId}`;
}

export const teamsApi: TeamsApi = {
  async listTeams(ctx) {
    const res = await api().client.get(`/api/v1/workspaces/${ctx.workspaceId}/teams`, ListTeamsResponse, sendOpts(ctx));
    return res.teams;
  },
  async createTeam(ctx, input) {
    const res = await api().client.send(
      "POST",
      `/api/v1/workspaces/${ctx.workspaceId}/teams`,
      input,
      TeamResponse,
      sendOpts(ctx),
    );
    return res.team;
  },
  async updateTeam(ctx, input) {
    const res = await api().client.send("PATCH", teamBase(ctx, input.teamId), input.patch, TeamResponse, sendOpts(ctx));
    return res.team;
  },
  removeTeam(ctx, input) {
    return api().client.send("DELETE", teamBase(ctx, input.teamId), input.body, EmptyResponse, sendOpts(ctx));
  },
  async listWorkspaceMembers(ctx) {
    const res = await api().client.get(
      `/api/v1/workspaces/${ctx.workspaceId}/members`,
      ListMembersResponse,
      sendOpts(ctx),
    );
    return res.members;
  },
  async listTeamMembers(ctx, teamId) {
    const res = await api().client.get(`${teamBase(ctx, teamId)}/members`, ListTeamMembersResponse, sendOpts(ctx));
    return res.members;
  },
  async addTeamMember(ctx, input) {
    const res = await api().client.send(
      "POST",
      `${teamBase(ctx, input.teamId)}/members`,
      input.body,
      TeamMemberResponse,
      sendOpts(ctx),
    );
    return res.member;
  },
  async updateTeamMemberRole(ctx, input) {
    const body: UpdateTeamMemberRoleRequest = { role: input.role };
    const res = await api().client.send(
      "PATCH",
      `${teamBase(ctx, input.teamId)}/members/${input.userId}`,
      body,
      TeamMemberResponse,
      sendOpts(ctx),
    );
    return res.member;
  },
  removeTeamMember(ctx, input) {
    return api().client.send(
      "DELETE",
      `${teamBase(ctx, input.teamId)}/members/${input.userId}`,
      undefined,
      EmptyResponse,
      sendOpts(ctx),
    );
  },
  joinTeam(ctx, teamId) {
    return api().client.send("POST", `${teamBase(ctx, teamId)}/join`, undefined, JoinTeamResponse, sendOpts(ctx));
  },
  async listJoinRequests(ctx, teamId) {
    const res = await api().client.get(`${teamBase(ctx, teamId)}/requests`, ListTeamJoinRequestsResponse, sendOpts(ctx));
    return res.requests;
  },
  approveJoinRequest(ctx, input) {
    return api().client.send(
      "POST",
      `${teamBase(ctx, input.teamId)}/requests/${input.userId}/approve`,
      undefined,
      EmptyResponse,
      sendOpts(ctx),
    );
  },
  denyJoinRequest(ctx, input) {
    return api().client.send(
      "POST",
      `${teamBase(ctx, input.teamId)}/requests/${input.userId}/deny`,
      undefined,
      EmptyResponse,
      sendOpts(ctx),
    );
  },
};
