import { InvitationId, UserId, WorkspaceId, WorkspaceRole } from "@tn/core/contracts";
import { and, asc, eq, gt, inArray, isNull } from "drizzle-orm";
import type { Scoped, ScopedRead } from "../../../db/scoped.ts";
import type { WriteTx } from "../../../db/tx.ts";
import type { Conn } from "../repo.ts";
import { invitations, teamJoinRequests, teamMembers, workspaceMembers } from "../tables.ts";

export type WorkspaceMemberRow = {
  userId: UserId;
  role: WorkspaceRole;
  joinedAt: Date;
};

/** Lists all members of the scoped workspace, oldest join first (ties by user id). */
export async function listMembers(s: ScopedRead): Promise<WorkspaceMemberRow[]> {
  const rows = await s.orm
    .select({
      userId: workspaceMembers.userId,
      role: workspaceMembers.role,
      joinedAt: workspaceMembers.createdAt,
    })
    .from(workspaceMembers)
    .where(eq(workspaceMembers.workspaceId, s.workspaceId))
    .orderBy(asc(workspaceMembers.createdAt), asc(workspaceMembers.userId));
  return rows.map((row) => ({
    userId: UserId.parse(row.userId),
    role: WorkspaceRole.parse(row.role),
    joinedAt: row.joinedAt,
  }));
}

/** Finds a workspace member row inside the write tx, optionally locking it `FOR UPDATE`. */
export async function findMember(
  s: Scoped,
  userId: UserId,
  opts?: { forUpdate?: boolean },
): Promise<WorkspaceMemberRow | null> {
  const base = s.tx.orm
    .select({
      userId: workspaceMembers.userId,
      role: workspaceMembers.role,
      joinedAt: workspaceMembers.createdAt,
    })
    .from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, s.workspaceId), eq(workspaceMembers.userId, userId)))
    .limit(1);
  const [row] = opts?.forUpdate === true ? await base.for("update") : await base;
  if (row === undefined) return null;
  return {
    userId: UserId.parse(row.userId),
    role: WorkspaceRole.parse(row.role),
    joinedAt: row.joinedAt,
  };
}

/**
 * Locks all owner rows in the scoped workspace `FOR UPDATE` (in user-id order, so concurrent writers
 * acquire them in the same sequence) and returns the count. Call it before locking any other member row.
 */
export async function countOwnersForUpdate(s: Scoped): Promise<number> {
  const rows = await s.tx.orm
    .select({ userId: workspaceMembers.userId })
    .from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, s.workspaceId), eq(workspaceMembers.role, "owner")))
    .orderBy(asc(workspaceMembers.userId))
    .for("update");
  return rows.length;
}

/** Updates a workspace member's role; returns `false` if the row does not exist. */
export async function setRole(s: Scoped, userId: UserId, role: WorkspaceRole): Promise<boolean> {
  const updated = await s.tx.orm
    .update(workspaceMembers)
    .set({ role })
    .where(and(eq(workspaceMembers.workspaceId, s.workspaceId), eq(workspaceMembers.userId, userId)))
    .returning({ userId: workspaceMembers.userId });
  return updated.length > 0;
}

/**
 * Deletes a workspace member and their `team_members` and `team_join_requests` rows in the
 * workspace (`team_join_requests` has no FK to `workspace_members`, so it is deleted explicitly).
 */
export async function deleteMember(s: Scoped, userId: UserId): Promise<boolean> {
  await s.tx.orm
    .delete(teamJoinRequests)
    .where(and(eq(teamJoinRequests.workspaceId, s.workspaceId), eq(teamJoinRequests.userId, userId)));
  await s.tx.orm
    .delete(teamMembers)
    .where(and(eq(teamMembers.workspaceId, s.workspaceId), eq(teamMembers.userId, userId)));
  const deleted = await s.tx.orm
    .delete(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, s.workspaceId), eq(workspaceMembers.userId, userId)))
    .returning({ userId: workspaceMembers.userId });
  return deleted.length > 0;
}

/**
 * Revokes all pending, unexpired invitations created by `userId` in `workspaceId`.
 * Same module (`workspaces`): writes `invitations.revoked_at` inside the removal/demotion tx.
 */
// eslint-disable-next-line max-params -- contract signature: (tx, workspaceId, userId, now)
export async function revokePendingInvitesBy(
  tx: WriteTx,
  workspaceId: WorkspaceId,
  userId: UserId,
  now: Date,
): Promise<InvitationId[]> {
  const rows = await tx.orm
    .update(invitations)
    .set({ revokedAt: now })
    .where(
      and(
        eq(invitations.workspaceId, workspaceId),
        eq(invitations.invitedBy, userId),
        isNull(invitations.revokedAt),
        isNull(invitations.acceptedAt),
        gt(invitations.expiresAt, now),
      ),
    )
    .returning({ id: invitations.id });
  return rows.map((row) => InvitationId.parse(row.id));
}

// unscoped: fan-out read for jobs (reconcile item 20); never called from a route
export async function listMemberIds(db: Conn, workspaceId: WorkspaceId): Promise<UserId[]> {
  const rows = await db.orm
    .select({ userId: workspaceMembers.userId })
    .from(workspaceMembers)
    .where(eq(workspaceMembers.workspaceId, workspaceId))
    .orderBy(asc(workspaceMembers.createdAt), asc(workspaceMembers.userId));
  return rows.map((row) => UserId.parse(row.userId));
}

/** Which of `userIds` are members of the workspace. */
export async function filterMemberIds(db: Conn, workspaceId: WorkspaceId, userIds: readonly UserId[]): Promise<UserId[]> {
  if (userIds.length === 0) return [];
  const rows = await db.orm
    .select({ userId: workspaceMembers.userId })
    .from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, workspaceId), inArray(workspaceMembers.userId, [...userIds])));
  return rows.map((row) => UserId.parse(row.userId));
}
