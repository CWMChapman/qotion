import { TeamId, TeamRole, UserId } from "@tn/core/contracts";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { Scoped, ScopedRead } from "../../../../db/scoped.ts";
import { teamJoinRequests, teamMembers, workspaceMembers } from "../../tables.ts";

export type ReadScope = Scoped | ScopedRead;

function ormOf(s: ReadScope): NodePgDatabase {
  return "tx" in s ? s.tx.orm : s.orm;
}

export type TeamMemberRow = {
  userId: UserId;
  role: TeamRole;
  createdAt: Date;
};

export type TeamJoinRequestRow = {
  userId: UserId;
  createdAt: Date;
};

export async function isWorkspaceMember(s: ReadScope, userId: UserId): Promise<boolean> {
  const [row] = await ormOf(s)
    .select({ userId: workspaceMembers.userId })
    .from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, s.workspaceId), eq(workspaceMembers.userId, userId)))
    .limit(1);
  return row !== undefined;
}

export async function listWorkspaceAdminIds(s: ReadScope): Promise<UserId[]> {
  const rows = await ormOf(s)
    .select({ userId: workspaceMembers.userId })
    .from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, s.workspaceId), inArray(workspaceMembers.role, ["owner", "admin"])));
  return rows.map((r) => UserId.parse(r.userId));
}

export async function listTeamMembers(s: ReadScope, teamId: TeamId): Promise<TeamMemberRow[]> {
  const rows = await ormOf(s)
    .select({
      userId: teamMembers.userId,
      role: teamMembers.role,
      createdAt: teamMembers.createdAt,
    })
    .from(teamMembers)
    .where(and(eq(teamMembers.workspaceId, s.workspaceId), eq(teamMembers.teamId, teamId)))
    .orderBy(asc(teamMembers.createdAt), asc(teamMembers.userId));
  return rows.map((r) => ({
    userId: UserId.parse(r.userId),
    role: TeamRole.parse(r.role),
    createdAt: r.createdAt,
  }));
}

export async function findTeamMember(s: ReadScope, teamId: TeamId, userId: UserId): Promise<TeamMemberRow | null> {
  const [row] = await ormOf(s)
    .select({
      userId: teamMembers.userId,
      role: teamMembers.role,
      createdAt: teamMembers.createdAt,
    })
    .from(teamMembers)
    .where(
      and(eq(teamMembers.workspaceId, s.workspaceId), eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId)),
    )
    .limit(1);
  return row === undefined
    ? null
    : { userId: UserId.parse(row.userId), role: TeamRole.parse(row.role), createdAt: row.createdAt };
}

/** Inserts a team member; returns `false` when the user is already a member of the team. */
export async function insertTeamMemberRow(
  s: Scoped,
  row: { teamId: TeamId; userId: UserId; role: TeamRole; at: Date },
): Promise<boolean> {
  const inserted = await s.tx.orm
    .insert(teamMembers)
    .values({
      workspaceId: s.workspaceId,
      teamId: row.teamId,
      userId: row.userId,
      role: row.role,
      createdAt: row.at,
    })
    .onConflictDoNothing()
    .returning({ userId: teamMembers.userId });
  return inserted.length > 0;
}

export async function updateTeamMemberRoleRow(
  s: Scoped,
  row: { teamId: TeamId; userId: UserId; role: TeamRole },
): Promise<TeamMemberRow | null> {
  const [updated] = await s.tx.orm
    .update(teamMembers)
    .set({ role: row.role })
    .where(
      and(eq(teamMembers.workspaceId, s.workspaceId), eq(teamMembers.teamId, row.teamId), eq(teamMembers.userId, row.userId)),
    )
    .returning({
      userId: teamMembers.userId,
      role: teamMembers.role,
      createdAt: teamMembers.createdAt,
    });
  return updated === undefined
    ? null
    : { userId: UserId.parse(updated.userId), role: TeamRole.parse(updated.role), createdAt: updated.createdAt };
}

export async function deleteTeamMemberRow(
  s: Scoped,
  input: { teamId: TeamId; userId: UserId },
): Promise<TeamMemberRow | null> {
  const [deleted] = await s.tx.orm
    .delete(teamMembers)
    .where(
      and(
        eq(teamMembers.workspaceId, s.workspaceId),
        eq(teamMembers.teamId, input.teamId),
        eq(teamMembers.userId, input.userId),
      ),
    )
    .returning({
      userId: teamMembers.userId,
      role: teamMembers.role,
      createdAt: teamMembers.createdAt,
    });
  return deleted === undefined
    ? null
    : { userId: UserId.parse(deleted.userId), role: TeamRole.parse(deleted.role), createdAt: deleted.createdAt };
}

/** Locks and counts current team owners inside the active transaction to guard against removing the last owner. */
export async function countTeamOwnersForUpdate(s: Scoped, teamId: TeamId): Promise<number> {
  const rows = await s.tx.orm
    .select({ userId: teamMembers.userId })
    .from(teamMembers)
    .where(and(eq(teamMembers.workspaceId, s.workspaceId), eq(teamMembers.teamId, teamId), eq(teamMembers.role, "owner")))
    .for("update");
  return rows.length;
}

/** Inserts a join request; returns `false` when a request already exists for this team and user. */
export async function insertJoinRequest(
  s: Scoped,
  row: { teamId: TeamId; userId: UserId; at: Date },
): Promise<boolean> {
  const inserted = await s.tx.orm
    .insert(teamJoinRequests)
    .values({
      workspaceId: s.workspaceId,
      teamId: row.teamId,
      userId: row.userId,
      createdAt: row.at,
    })
    .onConflictDoNothing()
    .returning({ userId: teamJoinRequests.userId });
  return inserted.length > 0;
}

export async function findJoinRequest(
  s: ReadScope,
  input: { teamId: TeamId; userId: UserId },
): Promise<TeamJoinRequestRow | null> {
  const [row] = await ormOf(s)
    .select({ userId: teamJoinRequests.userId, createdAt: teamJoinRequests.createdAt })
    .from(teamJoinRequests)
    .where(
      and(
        eq(teamJoinRequests.workspaceId, s.workspaceId),
        eq(teamJoinRequests.teamId, input.teamId),
        eq(teamJoinRequests.userId, input.userId),
      ),
    )
    .limit(1);
  return row === undefined ? null : { userId: UserId.parse(row.userId), createdAt: row.createdAt };
}

export async function listJoinRequests(s: ReadScope, teamId: TeamId): Promise<TeamJoinRequestRow[]> {
  const rows = await ormOf(s)
    .select({ userId: teamJoinRequests.userId, createdAt: teamJoinRequests.createdAt })
    .from(teamJoinRequests)
    .where(and(eq(teamJoinRequests.workspaceId, s.workspaceId), eq(teamJoinRequests.teamId, teamId)))
    .orderBy(asc(teamJoinRequests.createdAt), asc(teamJoinRequests.userId));
  return rows.map((r) => ({ userId: UserId.parse(r.userId), createdAt: r.createdAt }));
}

export async function deleteJoinRequest(s: Scoped, input: { teamId: TeamId; userId: UserId }): Promise<boolean> {
  const deleted = await s.tx.orm
    .delete(teamJoinRequests)
    .where(
      and(
        eq(teamJoinRequests.workspaceId, s.workspaceId),
        eq(teamJoinRequests.teamId, input.teamId),
        eq(teamJoinRequests.userId, input.userId),
      ),
    )
    .returning({ userId: teamJoinRequests.userId });
  return deleted.length > 0;
}
