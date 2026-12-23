import {
  NotificationPayload,
  type NotificationActor,
  type NotificationId,
  type NotificationItem,
  type TeamId,
  type UserId,
  type WorkspaceId,
} from "@tn/core/contracts";
import type { Db } from "../../../db/client.ts";
import type { NotificationRow } from "./repo.ts";

type TeamNoticeRead = {
  name: string;
  canManage: boolean;
  /** Start of the recipient's current membership; `null` when they are not in the team. */
  memberSince: Date | null;
  /** Unanswered join requests; empty unless the recipient can answer them. */
  pendingRequests: readonly { userId: UserId; since: Date }[];
};

type TeamPayload = Extract<NotificationPayload, { teamId: TeamId }>;

/** A notice older than the request or membership it spoke of does not come back with a later one. */
function stillApplies(team: TeamNoticeRead, payload: TeamPayload, createdAt: Date): boolean {
  if (payload.type === "team_join_request") {
    return team.canManage && team.pendingRequests.some((r) => r.userId === payload.actorId && createdAt >= r.since);
  }
  return team.memberSince !== null && createdAt >= team.memberSince;
}

export interface TeamRenderDeps {
  /**
   * The team as the recipient may see it now; `null` when it is gone or they left the workspace.
   * Without it (a narrow composition) team notices are not shown.
   */
  getTeamForNotification?: (
    db: Pick<Db, "orm">,
    opts: { workspaceId: WorkspaceId; teamId: TeamId; userId: UserId },
  ) => Promise<TeamNoticeRead | null>;
  getWorkspaceRow: (db: Pick<Db, "orm">, workspaceId: WorkspaceId) => Promise<{ slug: string } | null>;
  listMemberIds: (db: Pick<Db, "orm">, workspaceId: WorkspaceId) => Promise<UserId[]>;
  getUsersByIds: (db: Pick<Db, "orm">, ids: readonly UserId[]) => Promise<{ id: UserId; name: string }[]>;
}

/** Names of people who left the workspace are not shown. */
export function resolveActor(
  actorId: UserId | null,
  ctx: { memberIds: Set<UserId>; users: Map<UserId, string> },
): NotificationActor | null {
  if (actorId === null) return null;
  const name = ctx.memberIds.has(actorId) ? (ctx.users.get(actorId) ?? "@unknown") : "@unknown";
  return { kind: "user", id: actorId, name: name.slice(0, 200), clientName: null };
}

/**
 * Team notices resolve their names now and hide once they stop applying to the recipient: a join request once
 * it is answered or they can no longer answer it, the others when they leave the team.
 */
export async function renderTeamRows(
  db: Pick<Db, "orm">,
  deps: TeamRenderDeps,
  opts: { workspaceId: WorkspaceId; userId: UserId; rows: readonly NotificationRow[] },
): Promise<Map<NotificationId, NotificationItem>> {
  const out = new Map<NotificationId, NotificationItem>();
  const found = opts.rows.flatMap((row) => {
    const parsed = NotificationPayload.safeParse(row.payload);
    return row.pageId === null && parsed.success && "teamId" in parsed.data ? [{ row, payload: parsed.data }] : [];
  });
  if (found.length === 0) return out;

  const wsRow = await deps.getWorkspaceRow(db, opts.workspaceId);
  if (wsRow === null) return out;
  const teamIds = [...new Set(found.map((f) => f.payload.teamId))];
  const actorIds = [...new Set(found.map((f) => f.payload.actorId))];
  const [teamEntries, memberList, userRows] = await Promise.all([
    Promise.all(
      teamIds.map(async (teamId) => [
        teamId,
        (await deps.getTeamForNotification?.(db, { workspaceId: opts.workspaceId, teamId, userId: opts.userId })) ?? null,
      ] as const),
    ),
    deps.listMemberIds(db, opts.workspaceId),
    deps.getUsersByIds(db, actorIds),
  ]);
  const teams = new Map(teamEntries);
  const members = new Set(memberList);
  const users = new Map(userRows.map((u) => [u.id, u.name]));

  for (const { row, payload } of found) {
    const team = teams.get(payload.teamId) ?? null;
    if (team === null || !stillApplies(team, payload, row.createdAt)) continue;
    out.set(row.id, {
      id: row.id,
      type: payload.type,
      createdAt: row.createdAt.toISOString(),
      readAt: row.readAt === null ? null : row.readAt.toISOString(),
      workspaceSlug: wsRow.slug,
      actor: resolveActor(payload.actorId, { memberIds: members, users }),
      page: null,
      team: { id: payload.teamId, name: team.name.slice(0, 200), role: payload.type === "role_changed" ? payload.role : null },
      blockId: null,
      threadId: null,
      commentId: null,
      excerpt: null,
      statusChange: null,
    });
  }
  return out;
}
