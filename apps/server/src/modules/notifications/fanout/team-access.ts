import { TeamUserDiffV1, TeamMemberDiffV1, TeamMemberRoleChangedDiffV1, UserId, type NotificationPayload, type TeamId, type WorkspaceId } from "@tn/core/contracts";
import type { ActivityById } from "../../../db/activity-actors.ts";
import { fanoutCandidates, type FanoutCandidate, type FanoutDeps } from "./deliver.ts";

/** `userId` is the member the activity is about. */
type TeamNotice = { teamId: TeamId; userId: UserId } & (
  | { type: "team_join_request" | "team_join_approved" | "team_added" }
  | { type: "role_changed"; role: "owner" | "member" }
);

function readNotice(verb: string, diff: unknown): TeamNotice | null {
  if (verb === "team.join_requested" || verb === "team.request_approved") {
    const parsed = TeamUserDiffV1.safeParse(diff);
    if (!parsed.success) return null;
    const type = verb === "team.join_requested" ? "team_join_request" : "team_join_approved";
    return { type, teamId: parsed.data.teamId, userId: parsed.data.userId };
  }
  if (verb === "team.member_added") {
    const parsed = TeamMemberDiffV1.safeParse(diff);
    return parsed.success ? { type: "team_added", teamId: parsed.data.teamId, userId: parsed.data.userId } : null;
  }
  if (verb === "team.member_role_changed") {
    const parsed = TeamMemberRoleChangedDiffV1.safeParse(diff);
    if (!parsed.success || parsed.data.from === parsed.data.to) return null;
    return { type: "role_changed", teamId: parsed.data.teamId, userId: parsed.data.userId, role: parsed.data.to };
  }
  return null;
}

/**
 * Team join and access notices: a request goes to the people who can answer it, the rest to the member they
 * are about. Nobody is told about their own action.
 */
export async function fanoutTeamAccess(deps: FanoutDeps, workspaceId: WorkspaceId, act: ActivityById): Promise<void> {
  const actor = UserId.safeParse(act.actorId);
  const notice = readNotice(act.verb, act.diff);
  if (!actor.success || notice === null) return;
  const { type, teamId } = notice;
  let recipients = [notice.userId];
  let dedupeKey = `${type}:${act.id}`;
  if (type === "team_join_request") {
    // Keyed on the pending request, not the activity: asking again while it is pending notifies nobody twice.
    const since = (await deps.getJoinRequestSince?.(deps.db, { workspaceId, teamId, userId: notice.userId })) ?? null;
    if (since === null) return;
    dedupeKey = `${type}:${teamId}:${notice.userId}:${since.toISOString()}`;
    recipients = (await deps.listTeamApprovers?.(deps.db, { workspaceId, teamId })) ?? [];
  }
  const payload: NotificationPayload =
    notice.type === "role_changed"
      ? { v: 1, type: notice.type, teamId, actorId: actor.data, role: notice.role }
      : { v: 1, type: notice.type, teamId, actorId: actor.data };

  const candidates: FanoutCandidate[] = recipients
    .filter((userId) => userId !== actor.data)
    .map((userId) => ({
      workspaceId,
      userId,
      pageId: null,
      teamId,
      type,
      dedupeKey,
      payload,
    }));
  await fanoutCandidates(deps, candidates);
}
