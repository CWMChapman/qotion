import {
  TeamId,
  TeamKind,
  TeamListItem,
  TeamRole,
  TeamVisibility,
  UserId,
} from "@tn/core/contracts";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import type { Scoped, ScopedRead } from "../../../db/scoped.ts";
import { teamJoinRequests, teamMembers, teams, workspaceMembers } from "../tables.ts";

export type TeamRow = {
  id: TeamId;
  name: string;
  icon: string | null;
  visibility: TeamVisibility;
  kind: TeamKind;
  isDefault: boolean;
  position: string;
};

type TeamDbRow = typeof teams.$inferSelect;

function toTeamRow(r: TeamDbRow): TeamRow {
  return {
    id: TeamId.parse(r.id),
    name: r.name,
    icon: r.icon,
    visibility: TeamVisibility.parse(r.visibility),
    kind: TeamKind.parse(r.kind),
    isDefault: r.isDefault,
    position: r.position,
  };
}

function teamSelectFields(userId: UserId | null) {
  return {
    id: teams.id,
    name: teams.name,
    icon: teams.icon,
    visibility: teams.visibility,
    kind: teams.kind,
    isDefault: teams.isDefault,
    memberCount: sql<number>`(SELECT count(*)::int FROM ${teamMembers} tm WHERE tm.team_id = ${teams.id})`,
    myRole:
      userId === null
        ? sql<string | null>`NULL`
        : sql<string | null>`(SELECT tm.role FROM ${teamMembers} tm WHERE tm.team_id = ${teams.id} AND tm.user_id = ${userId} LIMIT 1)`,
    requested:
      userId === null
        ? sql<boolean>`false`
        : sql<boolean>`EXISTS (SELECT 1 FROM ${teamJoinRequests} r WHERE r.team_id = ${teams.id} AND r.user_id = ${userId})`,
  };
}

/** Lists every team in the workspace with memberCount, caller role, and pending request flag. */
export async function listTeams(s: ScopedRead, userId: UserId | null): Promise<TeamListItem[]> {
  const rows = await s.orm
    .select(teamSelectFields(userId))
    .from(teams)
    .where(eq(teams.workspaceId, s.workspaceId))
    .orderBy(asc(teams.position), asc(teams.id));
  return rows.map((row) => TeamListItem.parse(row));
}

export async function findTeamName(s: ScopedRead, teamId: TeamId): Promise<string | null> {
  const [row] = await s.orm
    .select({ name: teams.name })
    .from(teams)
    .where(and(eq(teams.workspaceId, s.workspaceId), eq(teams.id, teamId)))
    .limit(1);
  return row?.name ?? null;
}

/** Reads a single team formatted as `TeamListItem`; `null` when absent from the workspace. */
export async function getTeamListItem(
  s: ScopedRead,
  teamId: TeamId,
  userId: UserId | null,
): Promise<TeamListItem | null> {
  const [row] = await s.orm
    .select(teamSelectFields(userId))
    .from(teams)
    .where(and(eq(teams.workspaceId, s.workspaceId), eq(teams.id, teamId)))
    .limit(1);
  return row === undefined ? null : TeamListItem.parse(row);
}

/** Locks and returns a team row for update; `null` when absent from the workspace. */
export async function findTeamForUpdate(s: Scoped, teamId: TeamId): Promise<TeamRow | null> {
  const [row] = await s.tx.orm
    .select()
    .from(teams)
    .where(and(eq(teams.workspaceId, s.workspaceId), eq(teams.id, teamId)))
    .for("update")
    .limit(1);
  return row === undefined ? null : toTeamRow(row);
}

/** The greatest team position in the workspace; `null` when the workspace has no teams. */
export async function lastTeamPosition(s: Scoped): Promise<string | null> {
  const [row] = await s.tx.orm
    .select({ position: teams.position })
    .from(teams)
    .where(eq(teams.workspaceId, s.workspaceId))
    .orderBy(desc(teams.position))
    .limit(1);
  return row === undefined ? null : row.position;
}

export type NewTeamRow = {
  id: TeamId;
  name: string;
  icon: string | null;
  visibility: TeamVisibility;
  position: string;
  createdBy: UserId;
  at: Date;
};

/** Inserts a non-default team in the workspace. */
export async function insertTeam(s: Scoped, row: NewTeamRow): Promise<void> {
  await s.tx.orm.insert(teams).values({
    id: row.id,
    workspaceId: s.workspaceId,
    name: row.name,
    icon: row.icon,
    visibility: row.visibility,
    isDefault: false,
    position: row.position,
    createdBy: row.createdBy,
    createdAt: row.at,
  });
}

/** Adds a member to a team in the workspace. */
export async function insertTeamMember(
  s: Scoped,
  row: { teamId: TeamId; userId: UserId; role: TeamRole; at: Date },
): Promise<void> {
  await s.tx.orm.insert(teamMembers).values({
    workspaceId: s.workspaceId,
    teamId: row.teamId,
    userId: row.userId,
    role: row.role,
    createdAt: row.at,
  });
}

export type TeamPatch = {
  name?: string;
  icon?: string | null;
  visibility?: TeamVisibility;
};

/** Updates the given fields on a team and bumps its version. */
export async function updateTeam(s: Scoped, teamId: TeamId, patch: TeamPatch): Promise<TeamRow | null> {
  const [row] = await s.tx.orm
    .update(teams)
    .set({
      ...(patch.name === undefined ? {} : { name: patch.name }),
      ...(patch.icon === undefined ? {} : { icon: patch.icon }),
      ...(patch.visibility === undefined ? {} : { visibility: patch.visibility }),
      version: sql`${teams.version} + 1`,
    })
    .where(and(eq(teams.workspaceId, s.workspaceId), eq(teams.id, teamId)))
    .returning();
  return row === undefined ? null : toTeamRow(row);
}

/** Deletes the team row (team members, join requests and invitation teams cascade); `false` when absent. */
export async function deleteTeam(s: Scoped, teamId: TeamId): Promise<boolean> {
  const rows = await s.tx.orm
    .delete(teams)
    .where(and(eq(teams.workspaceId, s.workspaceId), eq(teams.id, teamId)))
    .returning({ id: teams.id });
  return rows.length > 0;
}

/** Workspace members who are not in `teamId` (used for post-commit access-changed fan-out). */
export async function listWorkspaceMembersNotInTeam(s: ScopedRead, teamId: TeamId): Promise<UserId[]> {
  const rows = await s.orm
    .select({ userId: workspaceMembers.userId })
    .from(workspaceMembers)
    .leftJoin(
      teamMembers,
      and(
        eq(teamMembers.workspaceId, s.workspaceId),
        eq(teamMembers.teamId, teamId),
        eq(teamMembers.userId, workspaceMembers.userId),
      ),
    )
    .where(and(eq(workspaceMembers.workspaceId, s.workspaceId), isNull(teamMembers.userId)));
  return rows.map((row) => UserId.parse(row.userId));
}
