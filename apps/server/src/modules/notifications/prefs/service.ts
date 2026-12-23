import {
  DEFAULT_NOTIFICATION_PREFS,
  NotificationPrefs as NotificationPrefsSchema,
  type NotificationPrefs,
  type NotificationPrefsResponse,
  type UserId,
  type WorkspaceId,
} from "@tn/core/contracts";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type pg from "pg";
import type { Db } from "../../../db/client.ts";
import { scoped, scopedRead } from "../../../db/scoped.ts";
import { runInTx } from "../../../db/tx.ts";
import { AppError } from "../../../errors.ts";
import { selfOp, type SelfOp } from "../../workspaces/index.ts";
import { getPrefs, putPrefs } from "./repo.ts";

export interface NotificationPrefsServiceDeps {
  pool: pg.Pool;
  orm: NodePgDatabase;
}

export interface PutNotificationPrefsServiceInput {
  workspaceId: WorkspaceId;
  prefs: NotificationPrefs;
  ifMatch?: number | undefined;
}

export interface NotificationPrefsService {
  get: SelfOp<{ workspaceId: WorkspaceId }, NotificationPrefsResponse>;
  put: SelfOp<PutNotificationPrefsServiceInput, NotificationPrefsResponse>;
}

/** Parses stored prefs JSONB; falls back to `UTC` if the stored `zone` is unparseable, or defaults otherwise. */
export function normalizeStoredPrefs(raw: unknown): NotificationPrefs {
  const direct = NotificationPrefsSchema.safeParse(raw);
  if (direct.success) return direct.data;
  if (typeof raw === "object" && raw !== null) {
    const withUtc = NotificationPrefsSchema.safeParse({ ...raw, zone: "UTC" });
    if (withUtc.success) return withUtc.data;
  }
  return { ...DEFAULT_NOTIFICATION_PREFS };
}

/** Effective notification preferences for `(userId, workspaceId)` (defaults when absent; bad zone → UTC). */
export async function getEffectivePrefs(
  db: Pick<Db, "orm">,
  opts: { userId: UserId; workspaceId: WorkspaceId },
): Promise<NotificationPrefs> {
  const row = await getPrefs(scopedRead(db.orm, opts.workspaceId), opts.userId);
  if (row === null) return { ...DEFAULT_NOTIFICATION_PREFS };
  return normalizeStoredPrefs(row.config);
}

/** Personal per-workspace notification preferences service (`selfOp`, no `withWrite`). */
export function createNotificationPrefsService(
  deps: NotificationPrefsServiceDeps,
): NotificationPrefsService {
  return {
    get: selfOp<{ workspaceId: WorkspaceId }, NotificationPrefsResponse>(async (ctx, input) => {
      const row = await getPrefs(scopedRead(deps.orm, input.workspaceId), ctx.actor.userId);
      if (row === null) {
        return { prefs: { ...DEFAULT_NOTIFICATION_PREFS }, version: 0 };
      }
      return { prefs: normalizeStoredPrefs(row.config), version: row.version };
    }),

    put: selfOp<PutNotificationPrefsServiceInput, NotificationPrefsResponse>(async (ctx, input) => {
      const result = await runInTx(deps.pool, async (tx) =>
        putPrefs(scoped(tx, input.workspaceId), ctx.actor.userId, {
          prefs: input.prefs,
          ifMatch: input.ifMatch,
          now: ctx.now,
        }),
      );
      if (!result.ok) {
        throw new AppError("STALE_VERSION");
      }
      return { prefs: input.prefs, version: result.version };
    }),
  };
}
