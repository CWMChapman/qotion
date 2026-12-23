import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import {
  CollectionId,
  ViewConfig,
  ViewId,
  storedViewCreated,
  storedViewDeleted,
  storedViewUpdated,
  type CreateViewBody,
  type DeleteViewResponse,
  type MoveViewBody,
  type PageId,
  type PutViewBody,
  type TeamId,
  type UserId,
  type ViewResponse,
} from "@tn/core/contracts";
import { keyBetween } from "@tn/core/domain";
import type { ServiceCtx } from "../../../db/ctx.ts";
import { scopedRead, type Scoped } from "../../../db/scoped.ts";
import { withWrite, type WriteDeps } from "../../../db/withWrite.ts";
import { AppError } from "../../../errors.ts";
import { op, type Op, type WorkspaceAccess } from "../../workspaces/index.ts";
import { createPagesPort, type PagesPort } from "../pages/access.ts";
import { defaultViewConfig } from "../schema/defaults.ts";
import { lockDbPage } from "../schema/locks.ts";
import { loadCollectionSchema } from "../schema/read.ts";
import { viewFacts } from "./access.ts";
import {
  countSiblings,
  deleteView,
  getView,
  insertView,
  listSiblings,
  moveView,
  toView,
  updateView,
  type SiblingView,
  type ViewRow,
} from "./repo.ts";

const MAX_VIEW_SIBLINGS = 50;

export type ViewServiceDeps = {
  write: WriteDeps;
  db: { orm: NodePgDatabase };
  access: Pick<WorkspaceAccess, "accessFacts">;
  pagesPort: PagesPort;
  now: () => Date;
  newId: () => string;
};

export type CreateViewServiceInput = CreateViewBody & { collectionId: CollectionId };
export type PutViewServiceInput = PutViewBody & { id: ViewId; ifMatch?: number };
export type MoveViewServiceInput = MoveViewBody & { id: ViewId };
export type DeleteViewServiceInput = { id: ViewId };
export type DuplicateViewServiceInput = { id: ViewId };

const COPY_SUFFIX = " (copy)";
const VIEW_NAME_MAX = 100;

function copyViewName(name: string): string {
  if (name.length + COPY_SUFFIX.length <= VIEW_NAME_MAX) return `${name}${COPY_SUFFIX}`;
  return `${name.slice(0, VIEW_NAME_MAX - COPY_SUFFIX.length)}${COPY_SUFFIX}`;
}

function requireUserId(ctx: ServiceCtx): UserId {
  if (ctx.actor.kind === "system") throw new AppError("FORBIDDEN");
  return ctx.actor.userId;
}

function positionAfterSibling(siblings: readonly SiblingView[], afterViewId: ViewId | null): string {
  if (afterViewId === null) return keyBetween(null, siblings[0]?.position ?? null);
  const index = siblings.findIndex((s) => s.id === afterViewId);
  const after = siblings[index];
  if (after === undefined) {
    throw new AppError("VALIDATION_FAILED", "Anchor view is not a sibling", { reason: "BAD_ANCHOR" });
  }
  const next = siblings.slice(index + 1).find((s) => s.position > after.position);
  return keyBetween(after.position, next?.position ?? null);
}

async function resolveEventTeamId(
  s: Scoped,
  opts: { dbTeamId: TeamId; hostPageId: PageId | null },
): Promise<TeamId> {
  if (opts.hostPageId === null) return opts.dbTeamId;
  await lockDbPage(s, opts.hostPageId, "share");
  // On the open transaction: a second pooled connection from here can deadlock the pool.
  const host = await createPagesPort({ orm: s.tx.orm }).getFacts(opts.hostPageId);
  if (host === null || host.workspaceId !== s.workspaceId || host.trashedAt !== null) {
    throw new AppError("NOT_FOUND");
  }
  return host.teamId;
}

async function loadExistingViewForFacts(deps: ViewServiceDeps, ctx: ServiceCtx, id: ViewId): Promise<ViewRow> {
  const view = await getView(scopedRead(deps.db.orm, ctx.workspaceId), id);
  if (view === null) throw new AppError("NOT_FOUND");
  return view;
}

async function lockLiveCollectionAndView(
  s: Scoped,
  id: ViewId,
): Promise<{ view: ViewRow; eventTeamId: TeamId }> {
  const peek = await getView(s, id);
  if (peek === null) throw new AppError("NOT_FOUND");
  const schema = await loadCollectionSchema(s, peek.collectionId, { lock: "share" });
  if (schema === null || schema.trashedAt !== null) throw new AppError("NOT_FOUND");
  const view = await getView(s, id, { lock: "update" });
  if (view === null) throw new AppError("NOT_FOUND");
  const eventTeamId = await resolveEventTeamId(s, { dbTeamId: schema.teamId, hostPageId: view.hostPageId });
  return { view, eventTeamId };
}

function replayView(idRaw: string | undefined) {
  return async (_tx: unknown, s: Scoped, prior: { targetId: string | null }): Promise<ViewResponse> => {
    const viewId = ViewId.parse(prior.targetId ?? idRaw);
    const view = await getView(s, viewId);
    if (view === null) throw new AppError("NOT_FOUND");
    return { view: toView(view) };
  };
}

function makeCreateOp(deps: ViewServiceDeps): Op<CreateViewServiceInput, ViewResponse> {
  return op(
    "page.update",
    (ctx, input) => viewFacts(deps, ctx, { collectionId: input.collectionId, hostPageId: input.hostPageId ?? null }),
    (ctx, input) => {
      const createdBy = requireUserId(ctx);
      return withWrite(deps.write, ctx, {
        intent: { verb: "view.create", targetType: "view" },
        run: async (_tx, s) => {
          const schema = await loadCollectionSchema(s, input.collectionId, { lock: "share" });
          if (schema === null || schema.trashedAt !== null) throw new AppError("NOT_FOUND");
          const hostPageId = input.hostPageId ?? null;
          const eventTeamId = await resolveEventTeamId(s, { dbTeamId: schema.teamId, hostPageId });
          const count = await countSiblings(s, input.collectionId, hostPageId);
          if (count >= MAX_VIEW_SIBLINGS) {
            throw new AppError("VALIDATION_FAILED", "View limit reached", { reason: "LIMIT_VIEWS" });
          }
          const siblings = await listSiblings(s, input.collectionId, hostPageId);
          const position = positionAfterSibling(siblings, input.afterViewId ?? null);
          const viewId = ViewId.parse(deps.newId());
          const base = defaultViewConfig({ id: viewId, name: input.name, type: input.type, properties: schema.properties });
          const parsed = ViewConfig.safeParse(input.config === undefined ? base : { ...base, ...input.config });
          if (!parsed.success) throw new AppError("VALIDATION_FAILED", "Invalid view config", { issues: parsed.error.issues });
          const inserted = await insertView(s, { id: viewId, collectionId: input.collectionId, hostPageId, config: parsed.data, position, createdBy, at: ctx.now });
          const view = toView(inserted);
          const event = storedViewCreated(eventTeamId, { collectionId: input.collectionId, viewId, hostPageId, version: inserted.version, ...(hostPageId === null ? { view } : {}) });
          return { result: { view }, activity: { verb: "view.create", targetType: "view", targetId: viewId, teamId: eventTeamId, event } };
        },
        replay: replayView(undefined),
      });
    },
  );
}

function makeUpdateOp(deps: ViewServiceDeps): Op<PutViewServiceInput, ViewResponse> {
  return op(
    "page.update",
    async (ctx, input) => {
      const existing = await loadExistingViewForFacts(deps, ctx, input.id);
      return viewFacts(deps, ctx, { collectionId: existing.collectionId, hostPageId: existing.hostPageId });
    },
    (ctx, input) => {
      if (input.ifMatch === undefined) {
        throw new AppError("VALIDATION_FAILED", "If-Match header is required", { reason: "IF_MATCH_REQUIRED" });
      }
      if (input.config.id !== input.id) {
        throw new AppError("VALIDATION_FAILED", "config.id must match view id", { reason: "VIEW_ID_MISMATCH" });
      }
      const parsed = ViewConfig.safeParse(input.config);
      if (!parsed.success) throw new AppError("VALIDATION_FAILED", "Invalid view config", { issues: parsed.error.issues });
      const ifMatch = input.ifMatch;
      return withWrite(deps.write, ctx, {
        intent: { verb: "view.update", targetType: "view", targetId: input.id },
        run: async (_tx, s) => {
          const { view: current, eventTeamId } = await lockLiveCollectionAndView(s, input.id);
          if (current.version !== ifMatch) throw new AppError("STALE_VERSION");
          const updated = await updateView(s, { id: input.id, config: parsed.data, ifMatch, at: ctx.now });
          if (updated === "stale") throw new AppError("STALE_VERSION");
          if (updated === "missing") throw new AppError("NOT_FOUND");
          const view = toView(updated);
          const event = storedViewUpdated(eventTeamId, { collectionId: updated.collectionId, viewId: updated.id, hostPageId: updated.hostPageId, version: updated.version, ...(updated.hostPageId === null ? { view } : {}) });
          return { result: { view }, activity: { verb: "view.update", targetType: "view", targetId: updated.id, teamId: eventTeamId, event } };
        },
        replay: replayView(input.id),
      });
    },
  );
}

function makeMoveOp(deps: ViewServiceDeps): Op<MoveViewServiceInput, ViewResponse> {
  return op(
    "page.update",
    async (ctx, input) => {
      const existing = await loadExistingViewForFacts(deps, ctx, input.id);
      return viewFacts(deps, ctx, { collectionId: existing.collectionId, hostPageId: existing.hostPageId });
    },
    (ctx, input) =>
      withWrite(deps.write, ctx, {
        intent: { verb: "view.move", targetType: "view", targetId: input.id },
        run: async (_tx, s) => {
          const { view: current, eventTeamId } = await lockLiveCollectionAndView(s, input.id);
          const siblings = (await listSiblings(s, current.collectionId, current.hostPageId)).filter((sib) => sib.id !== current.id);
          const position = positionAfterSibling(siblings, input.afterViewId);
          const moved = await moveView(s, { id: current.id, position, at: ctx.now });
          if (moved === null) throw new AppError("NOT_FOUND");
          const view = toView(moved);
          const event = storedViewUpdated(eventTeamId, { collectionId: moved.collectionId, viewId: moved.id, hostPageId: moved.hostPageId, version: moved.version, ...(moved.hostPageId === null ? { view } : {}) });
          return { result: { view }, activity: { verb: "view.move", targetType: "view", targetId: moved.id, teamId: eventTeamId, event } };
        },
        replay: replayView(input.id),
      }),
  );
}

function makeRemoveOp(deps: ViewServiceDeps): Op<DeleteViewServiceInput, DeleteViewResponse> {
  return op(
    "page.update",
    async (ctx, input) => {
      const existing = await loadExistingViewForFacts(deps, ctx, input.id);
      return viewFacts(deps, ctx, { collectionId: existing.collectionId, hostPageId: existing.hostPageId });
    },
    (ctx, input) =>
      withWrite(deps.write, ctx, {
        intent: { verb: "view.delete", targetType: "view", targetId: input.id },
        run: async (_tx, s) => {
          const { view: current, eventTeamId } = await lockLiveCollectionAndView(s, input.id);
          if (current.hostPageId === null && (await countSiblings(s, current.collectionId, null)) <= 1) {
            throw new AppError("VALIDATION_FAILED", "Cannot delete the last own view", { reason: "LAST_OWN_VIEW" });
          }
          const deleted = await deleteView(s, current.id);
          if (deleted === null) throw new AppError("NOT_FOUND");
          const event = storedViewDeleted(eventTeamId, { collectionId: deleted.collectionId, viewId: deleted.id, hostPageId: deleted.hostPageId });
          return { result: { viewId: deleted.id }, activity: { verb: "view.delete", targetType: "view", targetId: deleted.id, teamId: eventTeamId, event } };
        },
        replay: async (_tx, _s, prior) => ({ viewId: ViewId.parse(prior.targetId ?? input.id) }),
      }),
  );
}

function makeDuplicateOp(deps: ViewServiceDeps): Op<DuplicateViewServiceInput, ViewResponse> {
  return op(
    "page.update",
    async (ctx, input) => {
      const existing = await loadExistingViewForFacts(deps, ctx, input.id);
      return viewFacts(deps, ctx, { collectionId: existing.collectionId, hostPageId: existing.hostPageId });
    },
    (ctx, input) => {
      const createdBy = requireUserId(ctx);
      return withWrite(deps.write, ctx, {
        intent: { verb: "view.duplicate", targetType: "view" },
        run: async (_tx, s) => {
          const { view: source, eventTeamId } = await lockLiveCollectionAndView(s, input.id);
          const count = await countSiblings(s, source.collectionId, source.hostPageId);
          if (count >= MAX_VIEW_SIBLINGS) {
            throw new AppError("VALIDATION_FAILED", "View limit reached", { reason: "LIMIT_VIEWS" });
          }
          const siblings = await listSiblings(s, source.collectionId, source.hostPageId);
          const position = positionAfterSibling(siblings, source.id);
          const viewId = ViewId.parse(deps.newId());
          const sourceConfig = ViewConfig.parse(source.config);
          const config = ViewConfig.parse({ ...sourceConfig, id: viewId, name: copyViewName(sourceConfig.name) });
          const inserted = await insertView(s, {
            id: viewId,
            collectionId: source.collectionId,
            hostPageId: source.hostPageId,
            config,
            position,
            createdBy,
            at: ctx.now,
          });
          const view = toView(inserted);
          const event = storedViewCreated(eventTeamId, {
            collectionId: source.collectionId,
            viewId,
            hostPageId: source.hostPageId,
            version: inserted.version,
            ...(source.hostPageId === null ? { view } : {}),
          });
          return {
            result: { view },
            activity: { verb: "view.duplicate", targetType: "view", targetId: viewId, teamId: eventTeamId, event },
          };
        },
        replay: replayView(undefined),
      });
    },
  );
}

export function createViewService(deps: ViewServiceDeps) {
  return {
    create: makeCreateOp(deps),
    update: makeUpdateOp(deps),
    move: makeMoveOp(deps),
    remove: makeRemoveOp(deps),
    duplicate: makeDuplicateOp(deps),
  };
}

export type ViewService = ReturnType<typeof createViewService>;
