import type { NotificationPrefs, UserId } from "@tn/core/contracts";
import { and, eq, sql } from "drizzle-orm";
import type { Scoped, ScopedRead } from "../../../db/scoped.ts";
import { notificationPrefs } from "../tables.ts";

export interface StoredNotificationPrefsRow {
  config: unknown;
  version: number;
}

export interface PutNotificationPrefsInput {
  prefs: NotificationPrefs;
  ifMatch?: number | undefined;
  now: Date;
}

export type PutNotificationPrefsResult = { ok: true; version: number } | { ok: false };

/** Reads the caller's `notification_prefs` row for the scoped workspace, or `null` when absent. */
export async function getPrefs(
  s: ScopedRead,
  userId: UserId,
): Promise<StoredNotificationPrefsRow | null> {
  const [row] = await s.orm
    .select({ config: notificationPrefs.config, version: notificationPrefs.version })
    .from(notificationPrefs)
    .where(and(eq(notificationPrefs.workspaceId, s.workspaceId), eq(notificationPrefs.userId, userId)))
    .limit(1);
  return row ?? null;
}

/**
 * Upserts the caller's notification preferences for the scoped workspace and bumps `version` (starting at 1).
 * When `ifMatch` is provided, rejects with `{ ok: false }` if the stored version differs (missing row = 0).
 */
export async function putPrefs(
  s: Scoped,
  userId: UserId,
  input: PutNotificationPrefsInput,
): Promise<PutNotificationPrefsResult> {
  if (input.ifMatch !== undefined && input.ifMatch > 0) {
    const [updated] = await s.tx.orm
      .update(notificationPrefs)
      .set({
        config: input.prefs,
        version: sql`${notificationPrefs.version} + 1`,
        updatedAt: input.now,
      })
      .where(
        and(
          eq(notificationPrefs.workspaceId, s.workspaceId),
          eq(notificationPrefs.userId, userId),
          eq(notificationPrefs.version, input.ifMatch),
        ),
      )
      .returning({ version: notificationPrefs.version });
    return updated === undefined ? { ok: false } : { ok: true, version: updated.version };
  }

  const [upserted] = await s.tx.orm
    .insert(notificationPrefs)
    .values({
      workspaceId: s.workspaceId,
      userId,
      config: input.prefs,
      version: 1,
      updatedAt: input.now,
    })
    .onConflictDoUpdate({
      target: [notificationPrefs.workspaceId, notificationPrefs.userId],
      set: {
        config: input.prefs,
        version: sql`${notificationPrefs.version} + 1`,
        updatedAt: input.now,
      },
      ...(input.ifMatch === 0 ? { setWhere: eq(notificationPrefs.version, 0) } : {}),
    })
    .returning({ version: notificationPrefs.version });

  if (upserted === undefined) return { ok: false };
  return { ok: true, version: upserted.version };
}
