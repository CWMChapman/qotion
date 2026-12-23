import {
  AcceptInvitationResponse,
  type InvitationId,
  type MyInvitation,
  MyInvitationList,
  PreviewInvitationResponse,
  type UserId,
} from "@tn/core/contracts";
import { api } from "../../common/api/index.ts";

const EmptyResponse = { parse: (): void => undefined };

export interface InviteCallOptions {
  account: number;
  userId: UserId;
}

/** Pending invitations addressed to the signed-in user's verified email. */
export async function listMyInvitations(opts: InviteCallOptions): Promise<readonly MyInvitation[]> {
  const res = await api().client.get("/api/v1/me/invitations", MyInvitationList, opts);
  return res.items;
}

/** Accepts an invitation addressed to the signed-in user. */
export function acceptMyInvitation(
  invitationId: InvitationId,
  opts: InviteCallOptions,
): Promise<AcceptInvitationResponse> {
  return api().client.send(
    "POST",
    `/api/v1/me/invitations/${invitationId}/accept`,
    undefined,
    AcceptInvitationResponse,
    opts,
  );
}

/** Declines an invitation addressed to the signed-in user. */
export async function declineMyInvitation(invitationId: InvitationId, opts: InviteCallOptions): Promise<void> {
  await api().client.send("POST", `/api/v1/me/invitations/${invitationId}/decline`, undefined, EmptyResponse, opts);
}

/** Declines an invitation from its link; only the invited, verified email may do so. */
export async function declineInvitationByToken(token: string, opts: InviteCallOptions): Promise<void> {
  await api().client.send("POST", "/api/v1/invitations/decline", { token }, EmptyResponse, opts);
}


/** Previews an invitation for the given signed-in account without consuming it. */
export function previewInvitation(
  token: string,
  opts: InviteCallOptions,
): Promise<PreviewInvitationResponse> {
  return api().client.send(
    "POST",
    "/api/v1/invitations/preview",
    { token },
    PreviewInvitationResponse,
    opts,
  );
}

/** Accepts an invitation for the given signed-in account. */
export function acceptInvitation(
  token: string,
  opts: InviteCallOptions,
): Promise<AcceptInvitationResponse> {
  return api().client.send(
    "POST",
    "/api/v1/invitations/accept",
    { token },
    AcceptInvitationResponse,
    opts,
  );
}
