import type { TeamId, UserId, WorkspaceId } from "@tn/core/contracts";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { scopedRead } from "../../../../db/scoped.ts";
import { findTeamName } from "../repo.ts";
import { findJoinRequest, findTeamMember, listJoinRequests, listTeamMembers, listWorkspaceAdminIds } from "./repo.ts";

// Team reads for notifications, which may not query workspace-owned tables themselves.

type Orm = { orm: NodePgDatabase };
type TeamRef = { workspaceId: WorkspaceId; teamId: TeamId };

export async function getTeamName(db: Orm, opts: TeamRef): Promise<string | null> {
  return findTeamName(scopedRead(db.orm, opts.workspaceId), opts.teamId);
}

/** Who may answer a join request: the team's owners, else the workspace's owners and admins. */
export async function listTeamApproverIds(db: Orm, opts: TeamRef): Promise<UserId[]> {
  const scope = scopedRead(db.orm, opts.workspaceId);
  const members = await listTeamMembers(scope, opts.teamId);
  const owners = members.filter((m) => m.role === "owner").map((m) => m.userId);
  return owners.length > 0 ? owners : listWorkspaceAdminIds(scope);
}

/** When the user's current membership of the team began; `null` when they are not in it. */
export async function getTeamMemberSince(db: Orm, opts: TeamRef & { userId: UserId }): Promise<Date | null> {
  const member = await findTeamMember(scopedRead(db.orm, opts.workspaceId), opts.teamId, opts.userId);
  return member?.createdAt ?? null;
}

/** When the user's still unanswered join request was made; `null` when there is none. */
export async function getJoinRequestSince(db: Orm, opts: TeamRef & { userId: UserId }): Promise<Date | null> {
  const request = await findJoinRequest(scopedRead(db.orm, opts.workspaceId), opts);
  return request?.createdAt ?? null;
}

export async function listPendingJoinRequests(db: Orm, opts: TeamRef): Promise<{ userId: UserId; since: Date }[]> {
  const requests = await listJoinRequests(scopedRead(db.orm, opts.workspaceId), opts.teamId);
  return requests.map((r) => ({ userId: r.userId, since: r.createdAt }));
}
