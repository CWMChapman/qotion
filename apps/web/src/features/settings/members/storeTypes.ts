import type { Invitation, InvitationId, Member, TeamListItem, UserId, WorkspaceId } from "@tn/core/contracts";

export interface MembersContext {
  account: number;
  userId: UserId;
  workspaceId: WorkspaceId;
}

export interface MembersState {
  members: readonly Member[];
  invitations: readonly Invitation[];
  teams: readonly TeamListItem[];
  loading: boolean;
  pendingUsers: readonly UserId[];
  pendingInvites: readonly InvitationId[];
  error: string | null;
  toast: string | null;
}
