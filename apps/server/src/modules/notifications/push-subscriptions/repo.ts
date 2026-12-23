import { PushSubscriptionId, UserId } from "@tn/core/contracts";
import { and, count, desc, eq, inArray, ne, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { pushSubscriptions } from "../tables.ts";

export const MAX_PUSH_SUBSCRIPTIONS_PER_SESSION = 2;
export const MAX_PUSH_SUBSCRIPTIONS_PER_USER = 20;

export interface PushSubscriptionRow {
  id: PushSubscriptionId;
  userId: UserId;
  sessionId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  label: string | null;
  createdAt: Date;
  lastSuccessAt: Date | null;
  failureCount: number;
}

export interface UpsertPushSubscriptionInput {
  id: PushSubscriptionId;
  userId: UserId;
  sessionId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  label: string | null;
  now: Date;
}

function toRow(row: typeof pushSubscriptions.$inferSelect): PushSubscriptionRow {
  return {
    id: PushSubscriptionId.parse(row.id),
    userId: UserId.parse(row.userId),
    sessionId: row.sessionId,
    endpoint: row.endpoint,
    p256dh: row.p256dh,
    auth: row.auth,
    label: row.label,
    createdAt: row.createdAt,
    lastSuccessAt: row.lastSuccessAt,
    failureCount: row.failureCount,
  };
}

async function evictOverflow(
  txOrm: NodePgDatabase,
  opts: { userId: UserId; sessionId?: string; keepOther: number; keepId: PushSubscriptionId },
): Promise<void> {
  const scopeFilter =
    opts.sessionId === undefined
      ? eq(pushSubscriptions.userId, opts.userId)
      : and(eq(pushSubscriptions.userId, opts.userId), eq(pushSubscriptions.sessionId, opts.sessionId));

  const stale = await txOrm
    .select({ id: pushSubscriptions.id })
    .from(pushSubscriptions)
    .where(and(scopeFilter, ne(pushSubscriptions.id, opts.keepId)))
    .orderBy(desc(pushSubscriptions.createdAt), desc(pushSubscriptions.id))
    .offset(opts.keepOther);

  if (stale.length === 0) return;
  await txOrm
    .delete(pushSubscriptions)
    .where(inArray(pushSubscriptions.id, stale.map((r) => r.id)));
}

/**
 * Upserts a push subscription on `(endpoint, user_id)`, replacing `p256dh`, `auth`, `session_id`
 * and `label` together, then enforces the per-session (2) and per-user (20) caps in the same tx.
 */
export async function upsertSubscription(
  txOrm: NodePgDatabase,
  input: UpsertPushSubscriptionInput,
): Promise<PushSubscriptionId> {
  const [upserted] = await txOrm
    .insert(pushSubscriptions)
    .values({
      id: input.id,
      userId: input.userId,
      sessionId: input.sessionId,
      endpoint: input.endpoint,
      p256dh: input.p256dh,
      auth: input.auth,
      label: input.label,
      createdAt: input.now,
      failureCount: 0,
    })
    .onConflictDoUpdate({
      target: [pushSubscriptions.endpoint, pushSubscriptions.userId],
      set: {
        sessionId: input.sessionId,
        p256dh: input.p256dh,
        auth: input.auth,
        label: input.label,
        failureCount: 0,
      },
    })
    .returning({ id: pushSubscriptions.id });

  if (upserted === undefined) {
    throw new Error("upsertSubscription did not return a row");
  }
  const id = PushSubscriptionId.parse(upserted.id);

  await evictOverflow(txOrm, {
    userId: input.userId,
    sessionId: input.sessionId,
    keepOther: MAX_PUSH_SUBSCRIPTIONS_PER_SESSION - 1,
    keepId: id,
  });
  await evictOverflow(txOrm, {
    userId: input.userId,
    keepOther: MAX_PUSH_SUBSCRIPTIONS_PER_USER - 1,
    keepId: id,
  });

  return id;
}

/** Returns whether `userId` has a stored subscription for `endpoint`. */
export async function hasUserSubscription(
  orm: NodePgDatabase,
  input: { userId: UserId; endpoint: string },
): Promise<boolean> {
  const [row] = await orm
    .select({ id: pushSubscriptions.id })
    .from(pushSubscriptions)
    .where(and(eq(pushSubscriptions.userId, input.userId), eq(pushSubscriptions.endpoint, input.endpoint)))
    .limit(1);
  return row !== undefined;
}

/** Lists all push subscriptions belonging to `userId`, newest first. */
export async function listSubscriptionsForUser(
  orm: NodePgDatabase,
  userId: UserId,
): Promise<PushSubscriptionRow[]> {
  const rows = await orm
    .select()
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.userId, userId))
    .orderBy(desc(pushSubscriptions.createdAt), desc(pushSubscriptions.id));
  return rows.map(toRow);
}

/** Deletes `userId`'s subscription for `endpoint` and returns how many other users still use it. */
export async function deleteForUser(
  txOrm: NodePgDatabase,
  input: { userId: UserId; endpoint: string },
): Promise<{ remaining: number }> {
  await txOrm
    .delete(pushSubscriptions)
    .where(and(eq(pushSubscriptions.userId, input.userId), eq(pushSubscriptions.endpoint, input.endpoint)));

  const [row] = await txOrm
    .select({ total: count() })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.endpoint, input.endpoint));

  return { remaining: row?.total ?? 0 };
}

/** Deletes every push subscription bound to `sessionId` (called on session revocation). */
export async function deleteBySession(orm: NodePgDatabase, sessionId: string): Promise<void> {
  await orm.delete(pushSubscriptions).where(eq(pushSubscriptions.sessionId, sessionId));
}

/** Deletes a single push subscription by id (e.g. 404/410 gone, expired session, or 5 failures). */
export async function deleteById(orm: NodePgDatabase, id: PushSubscriptionId): Promise<void> {
  await orm.delete(pushSubscriptions).where(eq(pushSubscriptions.id, id));
}

/** Increments `failure_count` for `id` and returns the new count, or `null` if the row is gone. */
export async function bumpFailure(orm: NodePgDatabase, id: PushSubscriptionId): Promise<number | null> {
  const [updated] = await orm
    .update(pushSubscriptions)
    .set({ failureCount: sql`${pushSubscriptions.failureCount} + 1` })
    .where(eq(pushSubscriptions.id, id))
    .returning({ failureCount: pushSubscriptions.failureCount });
  return updated?.failureCount ?? null;
}

/** Records a successful push delivery on `id` and resets `failure_count` to 0. */
export async function markSuccess(orm: NodePgDatabase, id: PushSubscriptionId, now: Date): Promise<void> {
  await orm
    .update(pushSubscriptions)
    .set({ lastSuccessAt: now, failureCount: 0 })
    .where(eq(pushSubscriptions.id, id));
}
