import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type {
  DeleteFavoriteResponse,
  FavoriteList,
  FavoriteResponse,
  PageId,
  ReorderFavoriteInput,
} from "@tn/core/contracts";
import { can, keyBetween, type AccessFacts, type Actor } from "@tn/core/domain";
import { subjectOf, type ServiceCtx } from "../../../db/ctx.ts";
import { AppError } from "../../../errors.ts";
import { noticeFavoritesChanged } from "../../../infra/bus/notices.ts";
import type { Bus } from "../../../infra/bus/port.ts";
import { op, type Op, type WorkspaceAccess } from "../../workspaces/index.ts";
import { pageAccessFacts, type PagesPort } from "../pages/access.ts";
import {
  deleteFavorite,
  getFavorite,
  insertFavorite,
  listFavoritePositions,
  listFavorites,
  toFavoriteItem,
  updateFavoritePosition,
} from "./repo.ts";

export type FavoritesServiceDeps = {
  db: { orm: NodePgDatabase };
  access: WorkspaceAccess;
  pagesPort: PagesPort;
  bus: Bus;
};

function userActor(ctx: ServiceCtx): Actor {
  if (ctx.actor.kind === "system") throw new AppError("FORBIDDEN");
  return ctx.actor;
}

function userOnly<I, O>(run: (ctx: ServiceCtx, input: I, facts: AccessFacts) => Promise<O>) {
  return async (ctx: ServiceCtx, input: I, facts: AccessFacts): Promise<O> => {
    userActor(ctx);
    return run(ctx, input, facts);
  };
}

async function pageFacts(deps: FavoritesServiceDeps, ctx: ServiceCtx, pageId: PageId): Promise<AccessFacts> {
  const actor = userActor(ctx);
  const page = await deps.pagesPort.getFacts(pageId);
  if (page === null || page.workspaceId !== ctx.workspaceId) throw new AppError("NOT_FOUND");
  const facts = await deps.access.accessFacts(subjectOf(ctx), page.teamId);
  if (facts.membership !== null && !can(actor, "page.read", facts)) throw new AppError("NOT_FOUND");
  return facts.team === undefined ? facts : pageAccessFacts(page, facts.membership, facts.team);
}

function positionAfter(
  siblings: readonly { pageId: PageId; position: string }[],
  afterPageId: PageId | null,
): string {
  if (afterPageId === null) return keyBetween(null, siblings[0]?.position ?? null);
  const index = siblings.findIndex((s) => s.pageId === afterPageId);
  const after = siblings[index];
  if (after === undefined) {
    throw new AppError("VALIDATION_FAILED", "Anchor favorite not found", { reason: "BAD_ANCHOR" });
  }
  const next = siblings.slice(index + 1).find((s) => s.position > after.position);
  return keyBetween(after.position, next?.position ?? null);
}

function publishChanged(deps: FavoritesServiceDeps, ctx: ServiceCtx, userId: Actor["userId"]): void {
  deps.bus.publish(noticeFavoritesChanged({ workspaceId: ctx.workspaceId, userId }));
}

function makeListOp(deps: FavoritesServiceDeps): Op<undefined, FavoriteList> {
  return op(
    "workspace.read",
    (ctx) => deps.access.accessFacts(subjectOf(ctx)),
    userOnly(async (ctx) => {
      const actor = userActor(ctx);
      const teamIds = await deps.access.readablePageTeamIds(subjectOf(ctx));
      const rows = await listFavorites(deps.db.orm, { workspaceId: ctx.workspaceId, userId: actor.userId, teamIds });
      return { items: rows.map(toFavoriteItem) };
    }),
  );
}

function makeAddOp(deps: FavoritesServiceDeps): Op<{ pageId: PageId }, FavoriteResponse> {
  return op(
    "page.read",
    (ctx, input) => pageFacts(deps, ctx, input.pageId),
    userOnly(async (ctx, input) => {
      const actor = userActor(ctx);
      const page = await deps.pagesPort.getFacts(input.pageId);
      if (page === null || page.workspaceId !== ctx.workspaceId) throw new AppError("NOT_FOUND");
      if (page.trashedAt !== null) throw new AppError("PAGE_TRASHED");

      const existing = await getFavorite(deps.db.orm, {
        workspaceId: ctx.workspaceId,
        userId: actor.userId,
        pageId: input.pageId,
      });
      if (existing !== null) return { item: toFavoriteItem(existing) };

      const current = await listFavoritePositions(deps.db.orm, { workspaceId: ctx.workspaceId, userId: actor.userId });
      const position = keyBetween(current[current.length - 1]?.position ?? null, null);
      const inserted = await insertFavorite(deps.db.orm, {
        workspaceId: ctx.workspaceId,
        userId: actor.userId,
        pageId: input.pageId,
        position,
        createdAt: ctx.now,
      });
      const row = await getFavorite(deps.db.orm, {
        workspaceId: ctx.workspaceId,
        userId: actor.userId,
        pageId: input.pageId,
      });
      if (row === null) throw new AppError("NOT_FOUND");
      if (inserted) publishChanged(deps, ctx, actor.userId);
      return { item: toFavoriteItem(row) };
    }),
  );
}

function makeRemoveOp(deps: FavoritesServiceDeps): Op<{ pageId: PageId }, DeleteFavoriteResponse> {
  return op(
    "workspace.read",
    (ctx) => deps.access.accessFacts(subjectOf(ctx)),
    userOnly(async (ctx, input) => {
      const actor = userActor(ctx);
      const deleted = await deleteFavorite(deps.db.orm, {
        workspaceId: ctx.workspaceId,
        userId: actor.userId,
        pageId: input.pageId,
      });
      if (deleted) publishChanged(deps, ctx, actor.userId);
      return { pageId: input.pageId };
    }),
  );
}

function makeReorderOp(deps: FavoritesServiceDeps): Op<ReorderFavoriteInput, FavoriteResponse> {
  return op(
    "workspace.read",
    (ctx) => deps.access.accessFacts(subjectOf(ctx)),
    userOnly(async (ctx, input) => {
      const actor = userActor(ctx);
      if (input.afterPageId === input.pageId) {
        throw new AppError("VALIDATION_FAILED", "Cannot place a favorite after itself", { reason: "BAD_ANCHOR" });
      }
      const all = await listFavoritePositions(deps.db.orm, { workspaceId: ctx.workspaceId, userId: actor.userId });
      if (!all.some((f) => f.pageId === input.pageId)) throw new AppError("NOT_FOUND");
      const position = positionAfter(
        all.filter((f) => f.pageId !== input.pageId),
        input.afterPageId,
      );
      const updated = await updateFavoritePosition(deps.db.orm, {
        workspaceId: ctx.workspaceId,
        userId: actor.userId,
        pageId: input.pageId,
        position,
      });
      if (!updated) throw new AppError("NOT_FOUND");
      const row = await getFavorite(deps.db.orm, {
        workspaceId: ctx.workspaceId,
        userId: actor.userId,
        pageId: input.pageId,
      });
      if (row === null) throw new AppError("NOT_FOUND");
      publishChanged(deps, ctx, actor.userId);
      return { item: toFavoriteItem(row) };
    }),
  );
}

export function createFavoritesService(deps: FavoritesServiceDeps): {
  list: Op<undefined, FavoriteList>;
  add: Op<{ pageId: PageId }, FavoriteResponse>;
  remove: Op<{ pageId: PageId }, DeleteFavoriteResponse>;
  reorder: Op<ReorderFavoriteInput, FavoriteResponse>;
} {
  return {
    list: makeListOp(deps),
    add: makeAddOp(deps),
    remove: makeRemoveOp(deps),
    reorder: makeReorderOp(deps),
  };
}

export type FavoritesService = ReturnType<typeof createFavoritesService>;
