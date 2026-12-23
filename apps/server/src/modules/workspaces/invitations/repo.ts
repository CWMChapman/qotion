import {
  InvitationId,
  InviteMode,
  InviteRole,
  TeamId,
  UserId,
  WorkspaceId,
} from "@tn/core/contracts";
import { and, desc, eq, gt, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { Scoped, ScopedRead } from "../../../db/scoped.ts";
import type { WriteTx } from "../../../db/tx.ts";
import type { Conn } from "../repo.ts";
import { invitations, invitationTeams, workspaces } from "../tables.ts";

export type InvitationRow = {
  id: InvitationId;
  workspaceId: WorkspaceId;
  email: string | null;
  role: InviteRole;
  mode: InviteMode;
  nonce: string;
  tokenHash: string;
  invitedBy: UserId | null;
  createdAt: Date;
  expiresAt: Date;
  acceptedAt: Date | null;
  acceptedBy: UserId | null;
  revokedAt: Date | null;
  declinedAt: Date | null;
  declinedBy: UserId | null;
};

export type NewInvitation = {
  id: InvitationId;
  email: string | null;
  role: InviteRole;
  mode: InviteMode;
  nonce: string;
  tokenHash: string;
  invitedBy: UserId;
  createdAt: Date;
  expiresAt: Date;
};

type InvitationDbRow = typeof invitations.$inferSelect;

function toInvitationRow(r: InvitationDbRow): InvitationRow {
  return {
    id: InvitationId.parse(r.id),
    workspaceId: WorkspaceId.parse(r.workspaceId),
    email: r.email,
    role: InviteRole.parse(r.role),
    mode: InviteMode.parse(r.mode),
    nonce: r.nonce,
    tokenHash: r.tokenHash,
    invitedBy: r.invitedBy === null ? null : UserId.parse(r.invitedBy),
    createdAt: r.createdAt,
    expiresAt: r.expiresAt,
    acceptedAt: r.acceptedAt,
    acceptedBy: r.acceptedBy === null ? null : UserId.parse(r.acceptedBy),
    revokedAt: r.revokedAt,
    declinedAt: r.declinedAt,
    declinedBy: r.declinedBy === null ? null : UserId.parse(r.declinedBy),
  };
}

export async function insertInvitation(s: Scoped, row: NewInvitation): Promise<InvitationRow> {
  const [inserted] = await s.tx.orm
    .insert(invitations)
    .values({
      id: row.id,
      workspaceId: s.workspaceId,
      email: row.email,
      role: row.role,
      mode: row.mode,
      nonce: row.nonce,
      tokenHash: row.tokenHash,
      invitedBy: row.invitedBy,
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
    })
    .returning();
  if (inserted === undefined) throw new Error("insertInvitation: missing returning row");
  return toInvitationRow(inserted);
}

export async function insertInvitationTeams(
  s: Scoped,
  invitationId: InvitationId,
  teamIds: readonly TeamId[],
): Promise<void> {
  if (teamIds.length === 0) return;
  await s.tx.orm.insert(invitationTeams).values(
    teamIds.map((teamId) => ({
      workspaceId: s.workspaceId,
      invitationId,
      teamId,
    })),
  );
}

export async function getInvitationTeamIds(s: ScopedRead, invitationId: InvitationId): Promise<TeamId[]> {
  const rows = await s.orm
    .select({ teamId: invitationTeams.teamId })
    .from(invitationTeams)
    .where(and(eq(invitationTeams.workspaceId, s.workspaceId), eq(invitationTeams.invitationId, invitationId)));
  return rows.map((r) => TeamId.parse(r.teamId));
}

export async function listPending(
  s: ScopedRead,
  now: Date,
): Promise<Array<{ row: InvitationRow; teamIds: TeamId[] }>> {
  const rows = await s.orm
    .select()
    .from(invitations)
    .where(
      and(
        eq(invitations.workspaceId, s.workspaceId),
        isNull(invitations.acceptedAt),
        isNull(invitations.revokedAt),
        gt(invitations.expiresAt, now),
      ),
    )
    .orderBy(desc(invitations.createdAt), desc(invitations.id));
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const teamRows = await s.orm
    .select({ invitationId: invitationTeams.invitationId, teamId: invitationTeams.teamId })
    .from(invitationTeams)
    .where(and(eq(invitationTeams.workspaceId, s.workspaceId), inArray(invitationTeams.invitationId, ids)));
  const teamsByInv = new Map<string, TeamId[]>();
  for (const tr of teamRows) {
    const list = teamsByInv.get(tr.invitationId) ?? [];
    list.push(TeamId.parse(tr.teamId));
    teamsByInv.set(tr.invitationId, list);
  }
  return rows.map((r) => ({ row: toInvitationRow(r), teamIds: teamsByInv.get(r.id) ?? [] }));
}

export async function getById(
  s: ScopedRead,
  id: InvitationId,
): Promise<{ row: InvitationRow; teamIds: TeamId[] } | null> {
  const [row] = await s.orm
    .select()
    .from(invitations)
    .where(and(eq(invitations.workspaceId, s.workspaceId), eq(invitations.id, id)))
    .limit(1);
  if (row === undefined) return null;
  const teamIds = await getInvitationTeamIds(s, id);
  return { row: toInvitationRow(row), teamIds };
}

export async function lockInvitation(tx: WriteTx, id: InvitationId): Promise<InvitationRow | null> {
  const [row] = await tx.orm
    .select()
    .from(invitations)
    .where(eq(invitations.id, id))
    .for("update")
    .limit(1);
  return row === undefined ? null : toInvitationRow(row);
}

export async function consumeInvitation(
  tx: WriteTx,
  input: { id: InvitationId; userId: UserId; now: Date },
): Promise<InvitationRow | null> {
  const [row] = await tx.orm
    .update(invitations)
    .set({ acceptedAt: input.now, acceptedBy: input.userId })
    .where(
      and(
        eq(invitations.id, input.id),
        isNull(invitations.acceptedAt),
        isNull(invitations.revokedAt),
        gt(invitations.expiresAt, input.now),
      ),
    )
    .returning();
  return row === undefined ? null : toInvitationRow(row);
}

export async function revoke(s: Scoped, id: InvitationId, now: Date): Promise<InvitationRow | null> {
  const [row] = await s.tx.orm
    .update(invitations)
    .set({ revokedAt: now })
    .where(
      and(
        eq(invitations.workspaceId, s.workspaceId),
        eq(invitations.id, id),
        isNull(invitations.acceptedAt),
        isNull(invitations.revokedAt),
      ),
    )
    .returning();
  return row === undefined ? null : toInvitationRow(row);
}

export type RecentInviteFilter = {
  workspaceId?: WorkspaceId;
  invitedBy?: UserId;
  email?: string;
  hasEmail?: boolean;
};

export async function countRecent(db: Conn, filter: RecentInviteFilter, since: Date): Promise<number> {
  const conditions = [gt(invitations.createdAt, since)];
  if (filter.workspaceId !== undefined) conditions.push(eq(invitations.workspaceId, filter.workspaceId));
  if (filter.invitedBy !== undefined) conditions.push(eq(invitations.invitedBy, filter.invitedBy));
  if (filter.email !== undefined) conditions.push(eq(invitations.email, filter.email));
  if (filter.hasEmail === true) conditions.push(isNotNull(invitations.email));
  const [row] = await db.orm
    .select({ count: sql<number>`count(*)::int` })
    .from(invitations)
    .where(and(...conditions));
  return row?.count ?? 0;
}

// unscoped: job payload carries invitationId only
export async function findByIdUnscoped(db: Conn, id: InvitationId): Promise<InvitationRow | null> {
  const [row] = await db.orm
    .select()
    .from(invitations)
    .where(eq(invitations.id, id))
    .limit(1);
  return row === undefined ? null : toInvitationRow(row);
}

// unscoped: token/email lookup precedes workspace resolution
export async function findInvitationByTokenHash(db: Conn, hash: string): Promise<InvitationRow | null> {
  const [row] = await db.orm
    .select()
    .from(invitations)
    .where(eq(invitations.tokenHash, hash))
    .limit(1);
  return row === undefined ? null : toInvitationRow(row);
}

// unscoped: token/email lookup precedes workspace resolution
export function hasPendingInviteForEmail(db: Conn, now: () => Date): (email: string) => Promise<boolean> {
  return async (email: string): Promise<boolean> => {
    const normalized = email.trim().toLowerCase();
    if (normalized === "") return false;
    const [row] = await db.orm
      .select({ id: invitations.id })
      .from(invitations)
      .where(
        and(
          eq(invitations.email, normalized),
          isNull(invitations.acceptedAt),
          isNull(invitations.revokedAt),
          gt(invitations.expiresAt, now()),
        ),
      )
      .limit(1);
    return row !== undefined;
  };
}

export const MY_INVITATIONS_LIMIT = 50;

export type PendingForEmailRow = InvitationRow & { workspaceName: string; workspaceIcon: string | null };

/** Pending invitations addressed to `email` in live workspaces, newest first, at most 50. */
export async function listPendingForEmail(
  db: Conn,
  o: { email: string; now: Date },
): Promise<PendingForEmailRow[]> {
  const rows = await db.orm
    .select({ invitation: invitations, workspaceName: workspaces.name, workspaceIcon: workspaces.icon })
    .from(invitations)
    .innerJoin(workspaces, eq(workspaces.id, invitations.workspaceId))
    .where(
      and(
        eq(invitations.email, o.email),
        isNotNull(invitations.invitedBy),
        isNull(invitations.acceptedAt),
        isNull(invitations.revokedAt),
        gt(invitations.expiresAt, o.now),
        isNull(workspaces.deletedAt),
      ),
    )
    .orderBy(desc(invitations.createdAt), desc(invitations.id))
    .limit(MY_INVITATIONS_LIMIT);
  return rows.map(({ invitation, workspaceName, workspaceIcon }) => ({
    ...toInvitationRow(invitation),
    workspaceName,
    workspaceIcon,
  }));
}

/** The user who sent an invitation, or `null` when the row is gone or its inviter was deleted. */
export async function getInvitationInviter(
  db: Conn,
  o: { workspaceId: WorkspaceId; invitationId: InvitationId },
): Promise<UserId | null> {
  const [row] = await db.orm
    .select({ invitedBy: invitations.invitedBy })
    .from(invitations)
    .where(and(eq(invitations.workspaceId, o.workspaceId), eq(invitations.id, o.invitationId)))
    .limit(1);
  return row?.invitedBy === undefined || row.invitedBy === null ? null : UserId.parse(row.invitedBy);
}

/** Declines a pending invitation: sets `declined_at`/`declined_by` AND `revoked_at` (pending predicates keep working). */
export async function declineInvitation(
  tx: WriteTx,
  o: { id: InvitationId; userId: UserId; now: Date },
): Promise<InvitationRow | null> {
  const [row] = await tx.orm
    .update(invitations)
    .set({ declinedAt: o.now, declinedBy: o.userId, revokedAt: o.now })
    .where(
      and(
        eq(invitations.id, o.id),
        isNull(invitations.acceptedAt),
        isNull(invitations.revokedAt),
        gt(invitations.expiresAt, o.now),
      ),
    )
    .returning();
  return row === undefined ? null : toInvitationRow(row);
}
