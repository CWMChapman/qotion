import {
  DEFAULT_THEME,
  parseStoredThemePrefs,
  stampTheme,
  type LastWorkspaceResponse,
  type PrefsResponse,
  type ThemePrefs,
  type WorkspaceId,
} from "@tn/core/contracts";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type pg from "pg";
import { runInTx } from "../../../db/tx.ts";
import { AppError } from "../../../errors.ts";
import { selfOp, type SelfOp } from "../op.ts";
import { membership } from "../repo.ts";
import { getPrefs, putPrefs, setLastWorkspaceId } from "./repo.ts";

export interface PrefsServiceDeps {
  pool: pg.Pool;
  orm: NodePgDatabase;
}

export interface PutPrefsServiceInput {
  theme: ThemePrefs;
  ifMatch?: number | undefined;
}

export interface PrefsService {
  get: SelfOp<void, PrefsResponse>;
  put: SelfOp<PutPrefsServiceInput, PrefsResponse>;
  setLastWorkspace: SelfOp<{ workspaceId: WorkspaceId }, LastWorkspaceResponse>;
}

/** User-scoped theme preferences service (no workspace, no activity/bus). */
export function createPrefsService(deps: PrefsServiceDeps): PrefsService {
  return {
    get: selfOp<void, PrefsResponse>(async (ctx) => {
      const row = await getPrefs(deps.orm, ctx.actor.userId);
      if (row === null) {
        return { theme: { ...DEFAULT_THEME }, version: 0 };
      }
      return { theme: parseStoredThemePrefs(row.theme), version: row.version };
    }),

    put: selfOp<PutPrefsServiceInput, PrefsResponse>(async (ctx, input) => {
      const result = await runInTx(deps.pool, async (tx) =>
        putPrefs(tx, ctx.actor.userId, {
          theme: stampTheme(input.theme),
          ifMatch: input.ifMatch,
          now: ctx.now,
        }),
      );
      if (!result.ok) {
        throw new AppError("STALE_VERSION");
      }
      return { theme: input.theme, version: result.version };
    }),

    setLastWorkspace: selfOp<{ workspaceId: WorkspaceId }, LastWorkspaceResponse>(async (ctx, input) => {
      const member = await membership({ orm: deps.orm }, input.workspaceId, ctx.actor.userId);
      if (member === null) {
        throw new AppError("NOT_FOUND");
      }
      await runInTx(deps.pool, async (tx) =>
        setLastWorkspaceId(tx, ctx.actor.userId, { workspaceId: input.workspaceId, now: ctx.now }),
      );
      return { workspaceId: input.workspaceId };
    }),
  };
}
