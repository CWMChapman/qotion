// Invitation actions of the members store.
import type { CreateInvitationRequest, CreateInvitationResponse, InvitationId } from "@tn/core/contracts";
import { insertAt, setState, toErrorMessage, withoutId, type StoreInternals } from "./storeShared.ts";
import type { MembersContext } from "./storeTypes.ts";

export async function runCreateInvitation(
  internals: StoreInternals,
  input: CreateInvitationRequest,
  explicitCtx?: MembersContext,
): Promise<CreateInvitationResponse> {
  const ctx = explicitCtx ?? internals.ctx;
  if (ctx === null) throw new Error("Members context not set");
  const res = await internals.api.createInvitation({
    workspaceId: ctx.workspaceId,
    account: ctx.account,
    userId: ctx.userId,
    input,
  });
  setState(internals, { invitations: [res.invitation, ...internals.state.invitations] });
  return res;
}

export async function runRevokeInvitation(
  internals: StoreInternals,
  invitationId: InvitationId,
  explicitCtx?: MembersContext,
): Promise<void> {
  const ctx = explicitCtx ?? internals.ctx;
  if (ctx === null) return;
  const index = internals.state.invitations.findIndex((inv) => inv.id === invitationId);
  const removed = index >= 0 ? internals.state.invitations[index] : undefined;
  if (removed === undefined) return;

  setState(internals, {
    invitations: internals.state.invitations.filter((inv) => inv.id !== invitationId),
    pendingInvites: [...internals.state.pendingInvites, invitationId],
    toast: null,
  });
  try {
    await internals.api.revokeInvitation({
      workspaceId: ctx.workspaceId,
      account: ctx.account,
      userId: ctx.userId,
      invitationId,
    });
    setState(internals, { pendingInvites: withoutId(internals.state.pendingInvites, invitationId) });
  } catch (err) {
    setState(internals, {
      invitations: insertAt(internals.state.invitations, index, removed),
      pendingInvites: withoutId(internals.state.pendingInvites, invitationId),
      toast: toErrorMessage(err),
    });
  }
}

export async function runGetInviteLink(
  internals: StoreInternals,
  invitationId: InvitationId,
  explicitCtx?: MembersContext,
): Promise<string | null> {
  const ctx = explicitCtx ?? internals.ctx;
  if (ctx === null) return null;
  try {
    return await internals.api.getInviteLink({
      workspaceId: ctx.workspaceId,
      account: ctx.account,
      invitationId,
    });
  } catch (err) {
    setState(internals, { toast: toErrorMessage(err) });
    return null;
  }
}
