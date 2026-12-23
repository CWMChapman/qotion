import {
  TeamId,
  TeamKind,
  TeamRole,
  TeamSummary,
  TeamVisibility,
  UserId,
  WorkspaceId,
  WorkspaceRole,
  WorkspaceSummary,
} from "@tn/core/contracts";
import { and, asc, desc, eq, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { z } from "zod";
import type { AccessSubject } from "../../db/ctx.ts";
import type { Scoped, ScopedRead } from "../../db/scoped.ts";
import { teamMembers, teams, workspaceMembers, workspaces } from "./tables.ts";

/** Anything that carries the shared ORM: the `Db`, a `WriteTx`. */
export type Conn = { orm: NodePgDatabase };

const WorkspaceKind = z.enum(["personal", "shared"]);

export type WorkspaceRow = {
  id: WorkspaceId;
  slug: string;
  name: string;
  icon: string | null;
  kind: z.infer<typeof WorkspaceKind>;
  createdBy: UserId;
};

type WorkspaceDbRow = typeof workspaces.$inferSelect;

function toWorkspaceRow(r: WorkspaceDbRow): WorkspaceRow {
  return {
    id: WorkspaceId.parse(r.id),
    slug: r.slug,
    name: r.name,
    icon: r.icon,
    kind: WorkspaceKind.parse(r.kind),
    createdBy: UserId.parse(r.createdBy),
  };
}

export type NewWorkspace = {
  id: WorkspaceId;
  slug: string;
  name: string;
  kind: WorkspaceRow["kind"];
  createdBy: UserId;
  at: Date;
};

/** Workspaces are created before any tenant handle can exist, so this is the one unscoped insert. */
export async function insertWorkspace(db: Conn, row: NewWorkspace): Promise<void> {
  await db.orm.insert(workspaces).values({
    id: row.id,
    slug: row.slug,
    name: row.name,
    kind: row.kind,
    createdBy: row.createdBy,
    createdAt: row.at,
    updatedAt: row.at,
  });
}

export async function findPersonal(db: Conn, userId: UserId): Promise<WorkspaceRow | null> {
  const [row] = await db.orm
    .select()
    .from(workspaces)
    .where(and(eq(workspaces.createdBy, userId), eq(workspaces.kind, "personal")))
    .limit(1);
  return row === undefined ? null : toWorkspaceRow(row);
}

export async function findById(db: Conn, id: WorkspaceId): Promise<WorkspaceRow | null> {
  const [row] = await db.orm.select().from(workspaces).where(eq(workspaces.id, id)).limit(1);
  return row === undefined ? null : toWorkspaceRow(row);
}

/** Like `findById`, but a soft-deleted workspace reads as missing (invite preview, accept, email). */
export async function findLiveById(db: Conn, id: WorkspaceId): Promise<WorkspaceRow | null> {
  const [row] = await db.orm
    .select()
    .from(workspaces)
    .where(and(eq(workspaces.id, id), isNull(workspaces.deletedAt)))
    .limit(1);
  return row === undefined ? null : toWorkspaceRow(row);
}

export async function findBySlug(db: Conn, slug: string): Promise<WorkspaceRow | null> {
  const [row] = await db.orm.select().from(workspaces).where(eq(workspaces.slug, slug)).limit(1);
  return row === undefined ? null : toWorkspaceRow(row);
}

/**
 * Id, slug and name of one workspace. Non-op and unscoped: for jobs that already hold a workspace id
 * from a trusted payload (the notification consumer); request paths use the access/service layer.
 */
export async function getWorkspaceRow(
  db: Conn,
  workspaceId: WorkspaceId,
): Promise<{ id: WorkspaceId; slug: string; name: string } | null> {
  const [row] = await db.orm
    .select()
    .from(workspaces)
    .where(and(eq(workspaces.id, workspaceId), isNull(workspaces.deletedAt)))
    .limit(1);
  return row === undefined ? null : { id: WorkspaceId.parse(row.id), slug: row.slug, name: row.name };
}

/** The user's workspaces with their role, oldest first (ties by id). Soft-deleted workspaces are hidden. */
export async function listForUser(db: Conn, userId: UserId): Promise<WorkspaceSummary[]> {
  const rows = await db.orm
    .select({ ws: workspaces, role: workspaceMembers.role })
    .from(workspaceMembers)
    .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
    .where(and(eq(workspaceMembers.userId, userId), isNull(workspaces.deletedAt)))
    .orderBy(asc(workspaces.createdAt), asc(workspaces.id));
  return rows.map(({ ws, role }) => {
    const row = toWorkspaceRow(ws);
    return WorkspaceSummary.parse({
      id: row.id,
      slug: row.slug,
      name: row.name,
      icon: row.icon,
      kind: row.kind,
      role,
    });
  });
}

/** Inserts a workspace member; `false` when the user already is one. */
export async function insertMember(
  s: Scoped,
  row: { userId: UserId; role: WorkspaceRole; at: Date },
): Promise<boolean> {
  const inserted = await s.tx.orm
    .insert(workspaceMembers)
    .values({ workspaceId: s.workspaceId, userId: row.userId, role: row.role, createdAt: row.at })
    .onConflictDoNothing()
    .returning({ userId: workspaceMembers.userId });
  return inserted.length > 0;
}

export type NewTeam = {
  id: TeamId;
  name: string;
  visibility: TeamVisibility;
  kind?: TeamKind;
  ownerUserId?: UserId | null;
  isDefault: boolean;
  position: string;
  createdBy: UserId;
  at: Date;
};

export async function insertTeam(s: Scoped, row: NewTeam): Promise<void> {
  await s.tx.orm.insert(teams).values({
    id: row.id,
    workspaceId: s.workspaceId,
    name: row.name,
    visibility: row.visibility,
    kind: row.kind ?? "team",
    ownerUserId: row.ownerUserId ?? null,
    isDefault: row.isDefault,
    position: row.position,
    createdBy: row.createdBy,
    createdAt: row.at,
  });
}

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

/** The workspace's default team (exactly one per workspace we create). */
export async function findDefaultTeamId(s: Scoped): Promise<TeamId | null> {
  const [row] = await s.tx.orm
    .select({ id: teams.id })
    .from(teams)
    .where(and(eq(teams.workspaceId, s.workspaceId), eq(teams.isDefault, true)))
    .limit(1);
  return row === undefined ? null : TeamId.parse(row.id);
}

/** The greatest team position in the workspace (the next team sorts after it); `null` when it has no team. */
export async function lastTeamPosition(s: Scoped): Promise<string | null> {
  const [row] = await s.tx.orm
    .select({ position: teams.position })
    .from(teams)
    .where(eq(teams.workspaceId, s.workspaceId))
    .orderBy(desc(teams.position))
    .limit(1);
  return row === undefined ? null : row.position;
}

/** Teams the user may see: every non-private team, plus private ones they belong to. */
export async function teamsVisibleTo(s: ScopedRead, userId: UserId): Promise<TeamSummary[]> {
  const rows = await s.orm
    .select({ team: teams, myRole: teamMembers.role })
    .from(teams)
    .leftJoin(teamMembers, and(eq(teamMembers.teamId, teams.id), eq(teamMembers.userId, userId)))
    .where(and(eq(teams.workspaceId, s.workspaceId), or(sql`${teams.visibility} <> 'private'`, sql`${teamMembers.userId} IS NOT NULL`)))
    .orderBy(asc(teams.position), asc(teams.id));
  return rows.map(({ team, myRole }) =>
    TeamSummary.parse({
      id: team.id,
      name: team.name,
      icon: team.icon,
      visibility: team.visibility,
      kind: team.kind,
      isDefault: team.isDefault,
      myRole,
    }),
  );
}

/** The user's role in the workspace, `null` for a non-member or a soft-deleted workspace. */
export async function membership(
  db: Conn,
  workspaceId: WorkspaceId,
  userId: UserId,
): Promise<{ role: WorkspaceRole } | null> {
  const [row] = await db.orm
    .select({ role: workspaceMembers.role })
    .from(workspaceMembers)
    .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
    .where(
      and(
        eq(workspaceMembers.workspaceId, workspaceId),
        eq(workspaceMembers.userId, userId),
        isNull(workspaces.deletedAt),
      ),
    )
    .limit(1);
  return row === undefined ? null : { role: WorkspaceRole.parse(row.role) };
}

export type TeamFacts = {
  id: TeamId;
  visibility: TeamVisibility;
  kind: TeamKind;
  membership: { role: TeamRole } | null;
};

/** A team of the subject's workspace with the subject's own team role; `null` when it is not in that workspace. */
export async function teamFacts(db: Conn, subject: AccessSubject, teamId: TeamId): Promise<TeamFacts | null> {
  const [row] = await db.orm
    .select({ visibility: teams.visibility, kind: teams.kind, myRole: teamMembers.role })
    .from(teams)
    .leftJoin(teamMembers, and(eq(teamMembers.teamId, teams.id), eq(teamMembers.userId, subject.userId)))
    .where(and(eq(teams.workspaceId, subject.workspaceId), eq(teams.id, teamId)))
    .limit(1);
  if (row === undefined) return null;
  return {
    id: teamId,
    visibility: TeamVisibility.parse(row.visibility),
    kind: TeamKind.parse(row.kind),
    membership: row.myRole === null ? null : { role: TeamRole.parse(row.myRole) },
  };
}

/** Finds the user's personal team in `workspaceId`, or `null` when not yet created. */
export async function findPersonalTeam(
  db: Conn,
  workspaceId: WorkspaceId,
  userId: UserId,
): Promise<TeamId | null> {
  const [row] = await db.orm
    .select({ id: teams.id })
    .from(teams)
    .where(and(eq(teams.workspaceId, workspaceId), eq(teams.kind, "personal"), eq(teams.ownerUserId, userId)))
    .limit(1);
  return row === undefined ? null : TeamId.parse(row.id);
}

/** Postgres unique violation on `constraint` (also through a driver wrapper's `cause`). */
export function isUniqueViolation(err: unknown, constraint: string): boolean {
  if (typeof err !== "object" || err === null) return false;
  if (Reflect.get(err, "code") === "23505" && Reflect.get(err, "constraint") === constraint) return true;
  const cause: unknown = Reflect.get(err, "cause");
  return cause !== undefined && cause !== err && isUniqueViolation(cause, constraint);
}

/** Soft-deleted workspaces due for purge, oldest deletion first (the daily sweep's one unscoped query). */
export async function listWorkspacesDueForPurge(
  db: Conn,
  o: { before: Date; limit: number },
): Promise<WorkspaceId[]> {
  const rows = await db.orm
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(and(isNotNull(workspaces.deletedAt), lt(workspaces.deletedAt, o.before)))
    .orderBy(asc(workspaces.deletedAt), asc(workspaces.id))
    .limit(o.limit);
  return rows.map((row) => WorkspaceId.parse(row.id));
}

/** Final purge step: deletes the soft-deleted row only (members, teams, invitations, grants, tokens cascade). */
export async function deleteWorkspaceRow(db: Conn, workspaceId: WorkspaceId): Promise<boolean> {
  const rows = await db.orm
    .delete(workspaces)
    .where(and(eq(workspaces.id, workspaceId), isNotNull(workspaces.deletedAt)))
    .returning({ id: workspaces.id });
  return rows.length > 0;
}
