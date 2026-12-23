import {
  type CreateInvitationRequest,
  CreateInvitationResponse,
  type Invitation,
  type InvitationId,
  InvitationLinkResponse,
  ListInvitationsResponse,
  ListMembersResponse,
  ListTeamsResponse,
  type Member,
  type TeamListItem,
  UpdateMemberRoleResponse,
  type UserId,
  type WorkspaceId,
  type WorkspaceRole,
} from "@tn/core/contracts";
import { api, requireOnline } from "../../../common/api/index.ts";

const EmptyResponse = { parse: (): void => undefined };

export interface MembersReadRequest {
  workspaceId: WorkspaceId;
  account: number;
}

export interface UpdateMemberRoleParams {
  workspaceId: WorkspaceId;
  account: number;
  userId: UserId;
  targetUserId: UserId;
  role: WorkspaceRole;
}

export interface RemoveMemberParams {
  workspaceId: WorkspaceId;
  account: number;
  userId: UserId;
  targetUserId: UserId;
}

export interface CreateInvitationParams {
  workspaceId: WorkspaceId;
  account: number;
  userId: UserId;
  input: CreateInvitationRequest;
}

export interface RevokeInvitationParams {
  workspaceId: WorkspaceId;
  account: number;
  userId: UserId;
  invitationId: InvitationId;
}

export interface GetInviteLinkParams {
  workspaceId: WorkspaceId;
  account: number;
  invitationId: InvitationId;
}

export interface MembersApi {
  listMembers(req: MembersReadRequest): Promise<readonly Member[]>;
  updateMemberRole(req: UpdateMemberRoleParams): Promise<Member>;
  removeMember(req: RemoveMemberParams): Promise<void>;
  listInvitations(req: MembersReadRequest): Promise<readonly Invitation[]>;
  createInvitation(req: CreateInvitationParams): Promise<CreateInvitationResponse>;
  revokeInvitation(req: RevokeInvitationParams): Promise<void>;
  getInviteLink(req: GetInviteLinkParams): Promise<string>;
  listTeams(req: MembersReadRequest): Promise<readonly TeamListItem[]>;
}

function membersBasePath(workspaceId: WorkspaceId): string {
  return `/api/v1/workspaces/${workspaceId}/members`;
}

function invitationsBasePath(workspaceId: WorkspaceId): string {
  return `/api/v1/workspaces/${workspaceId}/invitations`;
}

export const membersApi: MembersApi = {
  listMembers: async ({ workspaceId, account }) => {
    const res = await api().client.get(membersBasePath(workspaceId), ListMembersResponse, { account });
    return res.members;
  },

  updateMemberRole: async ({ workspaceId, account, userId, targetUserId, role }) => {
    const res = await requireOnline(
      api().gateway.mutate(
        {
          kind: "member.update_role",
          method: "PATCH",
          path: `${membersBasePath(workspaceId)}/${targetUserId}`,
          body: { role },
          account,
          userId,
          workspaceId,
        },
        UpdateMemberRoleResponse,
      ),
    );
    return res.member;
  },

  removeMember: async ({ workspaceId, account, userId, targetUserId }) => {
    await requireOnline(
      api().gateway.mutate(
        {
          kind: "member.remove",
          method: "DELETE",
          path: `${membersBasePath(workspaceId)}/${targetUserId}`,
          body: {},
          account,
          userId,
          workspaceId,
        },
        EmptyResponse,
      ),
    );
  },

  listInvitations: async ({ workspaceId, account }) => {
    const res = await api().client.get(invitationsBasePath(workspaceId), ListInvitationsResponse, { account });
    return res.invitations;
  },

  createInvitation: ({ workspaceId, account, userId, input }) =>
    requireOnline(
      api().gateway.mutate(
        {
          kind: "invitation.create",
          method: "POST",
          path: invitationsBasePath(workspaceId),
          body: input,
          account,
          userId,
          workspaceId,
        },
        CreateInvitationResponse,
      ),
    ),

  revokeInvitation: async ({ workspaceId, account, userId, invitationId }) => {
    await requireOnline(
      api().gateway.mutate(
        {
          kind: "invitation.revoke",
          method: "DELETE",
          path: `${invitationsBasePath(workspaceId)}/${invitationId}`,
          body: {},
          account,
          userId,
          workspaceId,
        },
        EmptyResponse,
      ),
    );
  },

  getInviteLink: async ({ workspaceId, account, invitationId }) => {
    const res = await api().client.get(
      `${invitationsBasePath(workspaceId)}/${invitationId}/link`,
      InvitationLinkResponse,
      { account },
    );
    return res.link;
  },

  listTeams: async ({ workspaceId, account }) => {
    const res = await api().client.get(`/api/v1/workspaces/${workspaceId}/teams`, ListTeamsResponse, { account });
    return res.teams;
  },
};
