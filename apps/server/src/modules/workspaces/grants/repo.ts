import { ConsentId, UserId, WorkspaceId } from "@tn/core/contracts";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { WriteTx } from "../../../db/tx.ts";
import type { Conn } from "../repo.ts";
import { mcpGrants, workspaceMembers, workspaces } from "../tables.ts";

/** A consent older than this cannot be refreshed, so it is treated as gone. */
export const MAX_GRANT_AGE_MS = 90 * 24 * 60 * 60 * 1000;

/** The consent time: `consented_at` survives edits, so an edit never restarts the 90-day cap. */
const consentSince = () => sql<Date>`coalesce(${mcpGrants.consentedAt}, ${mcpGrants.createdAt})`;

/** A raw `sql` timestamp may come back as a string; callers always get a `Date`. */
const asDate = (value: unknown): Date => (value instanceof Date ? value : new Date(String(value)));

export type SupersedeInput = {
  userId: UserId;
  clientId: string;
  consentId: ConsentId;
  workspaceIds: readonly WorkspaceId[];
  now: Date;
  newId: () => string;
};

export type ActiveGrantRow = {
  consentId: ConsentId;
  clientId: string;
  workspaceId: WorkspaceId;
  workspaceName: string;
  createdAt: Date;
};

/** Atomically revokes any active grants for `(userId, clientId)` and inserts new rows for `workspaceIds`. */
export async function supersede(tx: WriteTx, input: SupersedeInput): Promise<void> {
  await tx.orm
    .update(mcpGrants)
    .set({ revokedAt: input.now })
    .where(and(eq(mcpGrants.userId, input.userId), eq(mcpGrants.clientId, input.clientId), isNull(mcpGrants.revokedAt)));

  if (input.workspaceIds.length === 0) return;

  await tx.orm.insert(mcpGrants).values(
    input.workspaceIds.map((workspaceId) => ({
      id: input.newId(),
      consentId: input.consentId,
      workspaceId,
      userId: input.userId,
      clientId: input.clientId,
      createdAt: input.now,
      consentedAt: input.now,
      revokedAt: null,
    })),
  );
}

/** Latest active consent for `(userId, clientId)`, or `null` when none exists. */
export async function activeConsentId(
  db: Conn,
  input: { userId: UserId; clientId: string },
): Promise<{ consentId: ConsentId; createdAt: Date } | null> {
  const effective = consentSince();
  const [row] = await db.orm
    .select({ consentId: mcpGrants.consentId, createdAt: effective })
    .from(mcpGrants)
    .where(and(eq(mcpGrants.userId, input.userId), eq(mcpGrants.clientId, input.clientId), isNull(mcpGrants.revokedAt)))
    .orderBy(desc(effective), desc(mcpGrants.id))
    .limit(1);
  if (row === undefined) return null;
  return { consentId: ConsentId.parse(row.consentId), createdAt: asDate(row.createdAt) };
}

/** Active granted workspaces for a specific `(consentId, userId, clientId)`. */
export async function grantedWorkspaces(
  db: Conn,
  input: { consentId: ConsentId; userId: UserId; clientId: string },
): Promise<Array<{ workspaceId: WorkspaceId; createdAt: Date }>> {
  const rows = await db.orm
    .select({ workspaceId: mcpGrants.workspaceId, createdAt: mcpGrants.createdAt })
    .from(mcpGrants)
    .where(
      and(
        eq(mcpGrants.consentId, input.consentId),
        eq(mcpGrants.userId, input.userId),
        eq(mcpGrants.clientId, input.clientId),
        isNull(mcpGrants.revokedAt),
      ),
    )
    .orderBy(asc(mcpGrants.createdAt), asc(mcpGrants.id));
  return rows.map((row) => ({ workspaceId: WorkspaceId.parse(row.workspaceId), createdAt: row.createdAt }));
}

/** All active grant rows for `userId` joined with workspace names, newest consent first. */
export async function listActiveForUser(db: Conn, userId: UserId): Promise<ActiveGrantRow[]> {
  const effective = consentSince();
  const rows = await db.orm
    .select({
      consentId: mcpGrants.consentId,
      clientId: mcpGrants.clientId,
      workspaceId: mcpGrants.workspaceId,
      workspaceName: workspaces.name,
      createdAt: effective,
    })
    .from(mcpGrants)
    .innerJoin(workspaces, eq(workspaces.id, mcpGrants.workspaceId))
    .where(and(eq(mcpGrants.userId, userId), isNull(mcpGrants.revokedAt)))
    .orderBy(desc(effective), asc(workspaces.createdAt), asc(workspaces.id));
  return rows.map((row) => ({
    consentId: ConsentId.parse(row.consentId),
    clientId: row.clientId,
    workspaceId: WorkspaceId.parse(row.workspaceId),
    workspaceName: row.workspaceName,
    createdAt: asDate(row.createdAt),
  }));
}

/** Earliest consent time of the active rows of `(userId, consentId)`; `null` when no row is active. */
export async function consentEffectiveSince(
  db: Conn,
  input: { userId: UserId; consentId: ConsentId },
): Promise<Date | null> {
  const effective = consentSince();
  const [row] = await db.orm
    .select({ since: effective })
    .from(mcpGrants)
    .where(and(eq(mcpGrants.userId, input.userId), eq(mcpGrants.consentId, input.consentId), isNull(mcpGrants.revokedAt)))
    .orderBy(asc(effective))
    .limit(1);
  return row === undefined ? null : asDate(row.since);
}

export type UpdateConsentInput = {
  userId: UserId;
  consentId: ConsentId;
  workspaceIds: readonly WorkspaceId[];
  now: Date;
  newId: () => string;
};

/**
 * Rewrites the workspace rows of one consent in place: removed workspaces are revoked, a revoked workspace the
 * user re-adds is revived with `created_at = now` (so `>= memberSince` holds), the rest are inserted. The consent
 * time is preserved on every row. Returns the `clientId`, or `null` when the consent has no active row.
 */
export async function updateConsent(tx: WriteTx, input: UpdateConsentInput): Promise<string | null> {
  const ofConsent = and(eq(mcpGrants.userId, input.userId), eq(mcpGrants.consentId, input.consentId));
  await tx.orm.select({ id: mcpGrants.id }).from(mcpGrants).where(ofConsent).for("update");
  // Read again once the locks are held: a concurrent edit that held them first may have inserted rows this
  // statement's snapshot could not see, and the last edit must win over them.
  const locked = await tx.orm.select().from(mcpGrants).where(ofConsent).for("update");
  const first = locked[0];
  const active = locked.filter((row) => row.revokedAt === null);
  if (first === undefined || active.length === 0) return null;

  const earliest = (row: (typeof locked)[number]): Date => row.consentedAt ?? row.createdAt;
  const consentedAt = locked.reduce((min, row) => (earliest(row) < min ? earliest(row) : min), earliest(first));
  const wanted = new Set<string>(input.workspaceIds);

  await tx.orm
    .update(mcpGrants)
    .set({ consentedAt })
    .where(and(eq(mcpGrants.userId, input.userId), eq(mcpGrants.consentId, input.consentId)));

  const removedIds = active.filter((row) => !wanted.has(row.workspaceId)).map((row) => row.id);
  if (removedIds.length > 0) {
    await tx.orm.update(mcpGrants).set({ revokedAt: input.now }).where(inArray(mcpGrants.id, removedIds));
  }
  const reviveIds = locked.filter((row) => row.revokedAt !== null && wanted.has(row.workspaceId)).map((row) => row.id);
  if (reviveIds.length > 0) {
    await tx.orm.update(mcpGrants).set({ revokedAt: null, createdAt: input.now }).where(inArray(mcpGrants.id, reviveIds));
  }
  const existing = new Set(locked.map((row) => row.workspaceId));
  const missing = input.workspaceIds.filter((workspaceId) => !existing.has(workspaceId));
  if (missing.length > 0) {
    await tx.orm.insert(mcpGrants).values(
      missing.map((workspaceId) => ({
        id: input.newId(),
        consentId: input.consentId,
        workspaceId,
        userId: input.userId,
        clientId: active[0]?.clientId ?? "",
        createdAt: input.now,
        consentedAt,
        revokedAt: null,
      })),
    );
  }
  return active[0]?.clientId ?? null;
}

/** Revokes all active grant rows for `(userId, consentId)`; returns the `clientId` or `null` if none matched. */
export async function revokeConsent(
  db: Conn,
  input: { userId: UserId; consentId: ConsentId; now: Date },
): Promise<string | null> {
  const updated = await db.orm
    .update(mcpGrants)
    .set({ revokedAt: input.now })
    .where(and(eq(mcpGrants.userId, input.userId), eq(mcpGrants.consentId, input.consentId), isNull(mcpGrants.revokedAt)))
    .returning({ clientId: mcpGrants.clientId });
  return updated[0]?.clientId ?? null;
}

/** Revokes all active grant rows for `(userId, workspaceId)` when workspace membership is lost. */
export async function revokeForMember(
  db: Conn,
  input: { userId: UserId; workspaceId: WorkspaceId; now: Date },
): Promise<number> {
  const updated = await db.orm
    .update(mcpGrants)
    .set({ revokedAt: input.now })
    .where(
      and(eq(mcpGrants.userId, input.userId), eq(mcpGrants.workspaceId, input.workspaceId), isNull(mcpGrants.revokedAt)),
    )
    .returning({ id: mcpGrants.id });
  return updated.length;
}

/** Revokes every active grant of the workspace (workspace delete). */
export async function revokeAllForWorkspace(db: Conn, workspaceId: WorkspaceId, now: Date): Promise<number> {
  const updated = await db.orm
    .update(mcpGrants)
    .set({ revokedAt: now })
    .where(and(eq(mcpGrants.workspaceId, workspaceId), isNull(mcpGrants.revokedAt)))
    .returning({ id: mcpGrants.id });
  return updated.length;
}

/** Membership start timestamp (`workspace_members.created_at`), or `null` when not a member of a live workspace. */
export async function memberSince(db: Conn, userId: UserId, workspaceId: WorkspaceId): Promise<Date | null> {
  const [row] = await db.orm
    .select({ createdAt: workspaceMembers.createdAt })
    .from(workspaceMembers)
    .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
    .where(
      and(
        eq(workspaceMembers.userId, userId),
        eq(workspaceMembers.workspaceId, workspaceId),
        isNull(workspaces.deletedAt),
      ),
    )
    .limit(1);
  return row?.createdAt ?? null;
}
