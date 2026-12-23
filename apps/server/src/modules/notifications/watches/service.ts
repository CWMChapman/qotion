import type { PageId, UserId, WatchResponse, WatchState, WorkspaceId } from "@tn/core/contracts";
import { can, type AccessFacts } from "@tn/core/domain";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type pg from "pg";
import { recentActorIds } from "../../../db/activity-actors.ts";
import type { Db } from "../../../db/client.ts";
import type { AccessSubject } from "../../../db/ctx.ts";
import { scoped, scopedRead } from "../../../db/scoped.ts";
import { runInTx } from "../../../db/tx.ts";
import { AppError } from "../../../errors.ts";
import type { PageFacts } from "../../content/index.ts";
import { selfOp, type SelfOp } from "../../workspaces/index.ts";
import type { RecipientAccess } from "../access/public.ts";
import { getWatchState, listPageWatchOverrides, setWatchState } from "./repo.ts";

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

export interface EffectiveWatchersInput {
  workspaceId: WorkspaceId;
  pageId: PageId;
  now: Date;
  extraUserIds?: readonly UserId[];
}

export type EffectiveWatchersFn = (
  db: Pick<Db, "orm">,
  opts: EffectiveWatchersInput,
) => Promise<UserId[]>;

export interface EffectiveWatchersDeps {
  getPageCreator: (
    db: Pick<Db, "orm">,
    opts: { workspaceId: WorkspaceId; pageId: PageId },
  ) => Promise<UserId | null>;
  recentEditors: (
    db: Pick<Db, "orm">,
    opts: { workspaceId: WorkspaceId; pageId: PageId; since: Date },
  ) => Promise<{ userId: UserId; lastAt: Date }[]>;
  recipientAccess: Pick<RecipientAccess, "filterReaders">;
}

/**
 * Resolves the effective watchers of a page:
 * creator ∪ recent actors (30d) ∪ recent body editors (30d) ∪ extraUserIds ∪ watches − mutes,
 * filtered to current page readers.
 */
export function createEffectiveWatchers(deps: EffectiveWatchersDeps): EffectiveWatchersFn {
  return async (db, opts) => {
    const since = new Date(opts.now.getTime() - THIRTY_DAYS_MS);
    const [creator, actors, editors, overrides] = await Promise.all([
      deps.getPageCreator(db, { workspaceId: opts.workspaceId, pageId: opts.pageId }),
      recentActorIds(db, { workspaceId: opts.workspaceId, targetId: opts.pageId, since }),
      deps.recentEditors(db, { workspaceId: opts.workspaceId, pageId: opts.pageId, since }),
      listPageWatchOverrides(scopedRead(db.orm, opts.workspaceId), opts.pageId),
    ]);

    const candidates = new Set<UserId>();
    if (creator !== null) candidates.add(creator);
    for (const actorId of actors) candidates.add(actorId);
    for (const editor of editors) {
      if (editor.lastAt >= since) candidates.add(editor.userId);
    }
    for (const extraId of opts.extraUserIds ?? []) candidates.add(extraId);
    for (const watcherId of overrides.watches) candidates.add(watcherId);
    for (const mutedId of overrides.mutes) candidates.delete(mutedId);

    return deps.recipientAccess.filterReaders(db, {
      workspaceId: opts.workspaceId,
      pageId: opts.pageId,
      userIds: [...candidates],
    });
  };
}

export interface WatchesServiceDeps {
  pool: pg.Pool;
  orm: NodePgDatabase;
  pages: {
    getFacts(pageId: PageId): Promise<PageFacts | null>;
  };
  workspaces: {
    accessFacts(subject: AccessSubject, teamId?: PageFacts["teamId"]): Promise<AccessFacts>;
  };
  effectiveWatchers: EffectiveWatchersFn;
}

export interface WatchesService {
  get: SelfOp<{ workspaceId: WorkspaceId; pageId: PageId }, WatchResponse>;
  put: SelfOp<{ workspaceId: WorkspaceId; pageId: PageId; state: WatchState }, WatchResponse>;
}

async function assertCanReadPage(
  deps: Pick<WatchesServiceDeps, "pages" | "workspaces">,
  opts: { actor: { kind: "user"; userId: UserId }; workspaceId: WorkspaceId; pageId: PageId; allowTrashed?: boolean },
): Promise<void> {
  const page = await deps.pages.getFacts(opts.pageId);
  const hidden = page !== null && page.trashedAt !== null && opts.allowTrashed !== true;
  if (page === null || hidden || page.workspaceId !== opts.workspaceId) {
    throw new AppError("NOT_FOUND");
  }
  const facts = await deps.workspaces.accessFacts(
    { userId: opts.actor.userId, workspaceId: opts.workspaceId },
    page.teamId,
  );
  if (!can(opts.actor, "page.read", facts)) {
    throw new AppError("NOT_FOUND");
  }
}

async function resolveWatching(
  deps: Pick<WatchesServiceDeps, "orm" | "effectiveWatchers">,
  opts: { userId: UserId; workspaceId: WorkspaceId; pageId: PageId; state: WatchState; now: Date },
): Promise<boolean> {
  if (opts.state === "watch") return true;
  if (opts.state === "mute") return false;
  const watchers = await deps.effectiveWatchers(
    { orm: deps.orm },
    { workspaceId: opts.workspaceId, pageId: opts.pageId, now: opts.now },
  );
  return watchers.includes(opts.userId);
}

/** Personal page watch/mute service (`selfOp`, no `withWrite`). */
export function createWatchesService(deps: WatchesServiceDeps): WatchesService {
  return {
    get: selfOp<{ workspaceId: WorkspaceId; pageId: PageId }, WatchResponse>(async (ctx, input) => {
      await assertCanReadPage(deps, {
        actor: ctx.actor,
        workspaceId: input.workspaceId,
        pageId: input.pageId,
        allowTrashed: true,
      });
      const state = await getWatchState(
        scopedRead(deps.orm, input.workspaceId),
        ctx.actor.userId,
        input.pageId,
      );
      const watching = await resolveWatching(deps, {
        userId: ctx.actor.userId,
        workspaceId: input.workspaceId,
        pageId: input.pageId,
        state,
        now: ctx.now,
      });
      return { state, watching };
    }),

    put: selfOp<{ workspaceId: WorkspaceId; pageId: PageId; state: WatchState }, WatchResponse>(
      async (ctx, input) => {
        await assertCanReadPage(deps, {
          actor: ctx.actor,
          workspaceId: input.workspaceId,
          pageId: input.pageId,
        });
        await runInTx(deps.pool, async (tx) =>
          setWatchState(scoped(tx, input.workspaceId), {
            userId: ctx.actor.userId,
            pageId: input.pageId,
            state: input.state,
            now: ctx.now,
          }),
        );
        const watching = await resolveWatching(deps, {
          userId: ctx.actor.userId,
          workspaceId: input.workspaceId,
          pageId: input.pageId,
          state: input.state,
          now: ctx.now,
        });
        return { state: input.state, watching };
      },
    ),
  };
}
