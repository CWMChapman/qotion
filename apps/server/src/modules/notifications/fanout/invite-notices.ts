import {
  InvitationAcceptedDiffV1,
  InvitationDeclinedDiffV1,
  type InvitationId,
  type NotificationPayload,
  type UserId,
  type WorkspaceId,
} from "@tn/core/contracts";
import type { ActivityById } from "../../../db/activity-actors.ts";
import { fanoutCandidates, type FanoutCandidate, type FanoutDeps } from "./deliver.ts";

// An invitation the recipient sent was answered: the inviter hears once, and only while they are still a member.

type InviteNotice = { invitationId: InvitationId; inviteeId: UserId; type: "invite_accepted" | "invite_declined" };

function readInviteNotice(verb: string, diff: unknown): InviteNotice | null {
  if (verb === "invitation.accepted") {
    const parsed = InvitationAcceptedDiffV1.safeParse(diff);
    return parsed.success
      ? { invitationId: parsed.data.invitationId, inviteeId: parsed.data.userId, type: "invite_accepted" }
      : null;
  }
  if (verb === "invitation.declined") {
    const parsed = InvitationDeclinedDiffV1.safeParse(diff);
    return parsed.success
      ? { invitationId: parsed.data.invitationId, inviteeId: parsed.data.userId, type: "invite_declined" }
      : null;
  }
  return null;
}

/** `invitation.accepted` / `invitation.declined` -> one notice to the inviter, when they still belong to the workspace. */
export async function fanoutInviteNotice(deps: FanoutDeps, workspaceId: WorkspaceId, act: ActivityById): Promise<void> {
  const notice = readInviteNotice(act.verb, act.diff);
  if (notice === null) return;
  const inviter = await deps.getInvitationInviter?.(deps.db, { workspaceId, invitationId: notice.invitationId });
  if (inviter === null || inviter === undefined || inviter === notice.inviteeId) return;
  const members = await deps.inboxRender.listMemberIds(deps.db, workspaceId);
  if (!members.includes(inviter)) return;

  const payload: NotificationPayload = {
    v: 1,
    type: notice.type,
    invitationId: notice.invitationId,
    actorId: notice.inviteeId,
  };
  const candidate: FanoutCandidate = {
    workspaceId,
    userId: inviter,
    pageId: null,
    type: notice.type,
    dedupeKey: `invite:${act.id}`,
    payload,
  };
  await fanoutCandidates(deps, [candidate]);
}
