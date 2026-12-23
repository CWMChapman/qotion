import { DEFAULT_THEME, stampTheme, WorkspaceId, type StoredThemePrefs, type UserId } from "@tn/core/contracts";
import { and, eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { WriteTx } from "../../../db/tx.ts";
import { userPrefs } from "../tables.ts";

export interface StoredPrefsRow {
  theme: unknown;
  version: number;
}

export interface PutPrefsInput {
  theme: StoredThemePrefs;
  ifMatch?: number | undefined;
  now: Date;
}

export type PutPrefsResult = { ok: true; version: number } | { ok: false };

/** Reads the user's raw `user_prefs` row, or `null` if none has been written yet. */
export async function getPrefs(orm: NodePgDatabase, userId: UserId): Promise<StoredPrefsRow | null> {
  const [row] = await orm
    .select({ theme: userPrefs.theme, version: userPrefs.version })
    .from(userPrefs)
    .where(eq(userPrefs.userId, userId));
  return row ?? null;
}

/**
 * Upserts the user's theme preferences and increments `version` (starting at 1).
 * When `ifMatch` is provided, rejects with `{ ok: false }` if the stored version does not match
 * (where a missing row has logical version 0).
 */
export async function putPrefs(tx: WriteTx, userId: UserId, input: PutPrefsInput): Promise<PutPrefsResult> {
  if (input.ifMatch !== undefined && input.ifMatch > 0) {
    const [updated] = await tx.orm
      .update(userPrefs)
      .set({
        theme: input.theme,
        version: sql`${userPrefs.version} + 1`,
        updatedAt: input.now,
      })
      .where(and(eq(userPrefs.userId, userId), eq(userPrefs.version, input.ifMatch)))
      .returning({ version: userPrefs.version });
    return updated === undefined ? { ok: false } : { ok: true, version: updated.version };
  }

  const [upserted] = await tx.orm
    .insert(userPrefs)
    .values({
      userId,
      theme: input.theme,
      version: 1,
      updatedAt: input.now,
    })
    .onConflictDoUpdate({
      target: userPrefs.userId,
      set: {
        theme: input.theme,
        version: sql`${userPrefs.version} + 1`,
        updatedAt: input.now,
      },
      ...(input.ifMatch === 0 ? { setWhere: eq(userPrefs.version, 0) } : {}),
    })
    .returning({ version: userPrefs.version });

  if (upserted === undefined) return { ok: false };
  return { ok: true, version: upserted.version };
}

/** Reads the user's recorded `last_workspace_id`, or `null` if unset. */
export async function getLastWorkspaceId(orm: NodePgDatabase, userId: UserId): Promise<WorkspaceId | null> {
  const [row] = await orm
    .select({ lastWorkspaceId: userPrefs.lastWorkspaceId })
    .from(userPrefs)
    .where(eq(userPrefs.userId, userId));
  if (row === undefined || row.lastWorkspaceId === null) return null;
  return WorkspaceId.parse(row.lastWorkspaceId);
}

/**
 * Upserts the user's `last_workspace_id` without modifying `theme` or `version`,
 * so `PUT /api/v1/me/prefs` `If-Match` concurrency on `theme` is unaffected.
 */
export async function setLastWorkspaceId(
  tx: WriteTx,
  userId: UserId,
  input: { workspaceId: WorkspaceId; now: Date },
): Promise<void> {
  await tx.orm
    .insert(userPrefs)
    .values({
      userId,
      theme: stampTheme(DEFAULT_THEME),
      lastWorkspaceId: input.workspaceId,
      version: 0,
      updatedAt: input.now,
    })
    .onConflictDoUpdate({
      target: userPrefs.userId,
      set: {
        lastWorkspaceId: input.workspaceId,
        updatedAt: input.now,
      },
    });
}

export { DEFAULT_THEME };
