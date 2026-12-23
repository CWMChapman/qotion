import { UserId, WorkspaceId } from "@tn/core/contracts";
import { and, eq, isNull, like, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Scoped } from "../../../db/scoped.ts";
import type { WriteTx } from "../../../db/tx.ts";
import type { Conn, WorkspaceRow } from "../repo.ts";
import { invitations, teamJoinRequests, workspaceMembers, workspaces } from "../tables.ts";

const WorkspaceKind = z.enum(["personal", "shared"]);

function toWorkspaceRow(r: typeof workspaces.$inferSelect): WorkspaceRow {
  return {
    id: WorkspaceId.parse(r.id),
    slug: r.slug,
    name: r.name,
    icon: r.icon,
    kind: WorkspaceKind.parse(r.kind),
    createdBy: UserId.parse(r.createdBy),
  };
}

/** Returns all existing workspace slugs equal to `base` or starting with `${base}-`. */
export async function findSlugsWithPrefix(db: Conn, base: string): Promise<string[]> {
  const rows = await db.orm
    .select({ slug: workspaces.slug })
    .from(workspaces)
    .where(or(eq(workspaces.slug, base), like(workspaces.slug, `${base}-%`)));
  return rows.map((r) => r.slug);
}

export interface UpdateWorkspacePatch {
  name?: string;
  icon?: string | null;
  at: Date;
}

/** Updates a workspace's mutable metadata (`name`, `icon`) and bumps `version` and `updatedAt`. */
export async function updateWorkspaceRow(
  db: Conn,
  workspaceId: WorkspaceId,
  patch: UpdateWorkspacePatch,
): Promise<WorkspaceRow | null> {
  const [row] = await db.orm
    .update(workspaces)
    .set({
      updatedAt: patch.at,
      version: sql`${workspaces.version} + 1`,
      ...(patch.name === undefined ? {} : { name: patch.name }),
      ...(patch.icon === undefined ? {} : { icon: patch.icon }),
    })
    .where(eq(workspaces.id, workspaceId))
    .returning();
  return row === undefined ? null : toWorkspaceRow(row);
}

/** Soft-deletes the workspace; `null` when it does not exist or is already deleted. */
export async function markDeleted(
  db: Conn,
  workspaceId: WorkspaceId,
  o: { at: Date; by: UserId | null },
): Promise<WorkspaceRow | null> {
  const [row] = await db.orm
    .update(workspaces)
    .set({
      deletedAt: o.at,
      deletedBy: o.by,
      updatedAt: o.at,
      version: sql`${workspaces.version} + 1`,
    })
    .where(and(eq(workspaces.id, workspaceId), isNull(workspaces.deletedAt)))
    .returning();
  return row === undefined ? null : toWorkspaceRow(row);
}

/**
 * Revokes every not-yet-accepted invitation of the workspace (expired ones included). Row locks wait
 * for an in-flight accept; the `accepted_at IS NULL` re-check then skips what it committed.
 */
export async function revokeAllPendingInvitations(tx: WriteTx, workspaceId: WorkspaceId, now: Date): Promise<void> {
  await tx.orm
    .update(invitations)
    .set({ revokedAt: now })
    .where(
      and(
        eq(invitations.workspaceId, workspaceId),
        isNull(invitations.revokedAt),
        isNull(invitations.acceptedAt),
      ),
    );
}

/** Reads the member ids, then removes every member, their team rows and team join requests. */
export async function deleteAllMembers(s: Scoped): Promise<UserId[]> {
  const rows = await s.tx.orm
    .select({ userId: workspaceMembers.userId })
    .from(workspaceMembers)
    .where(eq(workspaceMembers.workspaceId, s.workspaceId));
  await s.tx.orm
    .delete(teamJoinRequests)
    .where(eq(teamJoinRequests.workspaceId, s.workspaceId));
  await s.tx.orm
    .delete(workspaceMembers)
    .where(eq(workspaceMembers.workspaceId, s.workspaceId));
  return rows.map((row) => UserId.parse(row.userId));
}
