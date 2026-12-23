// Database store: normalized state over the HTTP api, optimistic writes with rollback, queued
// whole-document writes (views, properties) and the /ws reducer. Plain TS, no React; `useStore.ts` binds it.
import { CollectionId, type RowId, type ViewId } from "@tn/core/contracts";
import { type QuickFilterState } from "@tn/core/domain";
import { ApiError, api } from "../../common/api/index.ts";
import { registerQueueableKind } from "../../common/api/gateway.ts";
import { OFFLINE_NOT_CACHED, isOfflineError } from "../../common/offline/errors.ts";
import { ROW_PATCH_KIND, databaseApi } from "./api.ts";
import { type Ctx, type DatabaseActions, type DatabaseStoreDeps, propertyActions } from "./actions.ts";
import {
  type DbState,
  type Effect,
  type LoadStatus,
  addNotice,
  applyEvent,
  dropCollection,
  emptyState,
  omit,
  putBundle,
  removeRows,
  setRows,
} from "./events.ts";
import { clearRelated, linksUnnamed, relatedEvent, rowsNaming } from "./relatedRefs.ts";
import { createRollupRefresh, withRollups } from "./rollupRefresh.ts";
import { rowCoverActions } from "./rowCover.ts";
import { rowFileActions } from "./rowFiles.ts";
import { moveProperty } from "./propertyMove.ts";
import { createRow, duplicateRow, flushDeferredReads, patchRow, refreshRow, restoreRow, showTrashedRow, trashRow } from "./rowActions.ts";
import { moveRow } from "./rowMove.ts";
import { databaseSelectors } from "./selectors.ts";
import { templateActions } from "./templateActions.ts";
import { refreshTemplates } from "./templates.ts";
import { otherViewActions, updateView } from "./viewActions.ts";
import { randomUuid } from "../../common/id/randomUuid.ts";

export type { DatabaseActions, DatabaseStoreDeps } from "./actions.ts";
export type { DbState, LoadStatus, Notice, ServerEventMessage } from "./events.ts";
export { databaseSelectors } from "./selectors.ts";
export type { DbRef } from "./selectors.ts";
export type { MoveRowOptions, MoveRowRequest, RowAnchors } from "./actions.ts";

const gone = (e: unknown): boolean => e instanceof ApiError && (e.status === 404 || e.status === 403);
const viewHint = (viewId: ViewId | undefined): { viewId: ViewId } | undefined => (viewId === undefined ? undefined : { viewId });

async function reload(c: Ctx, id: CollectionId, viewId: ViewId | undefined): Promise<LoadStatus> {
  const scope = c.scope();
  const epoch = c.epoch();
  try {
    const [bundle, all] = await Promise.all([c.deps.api.fetchBundle(scope, id, viewHint(viewId)), c.deps.api.fetchAllRows(scope, id)]);
    if (c.epoch() !== epoch) return "loading";
    c.update((s) => ({ ...setRows(putBundle(s, bundle), { id, rows: all.rows, replace: true }), status: { ...s.status, [id]: "ready" } }));
    return "ready";
  } catch (error) {
    if (c.epoch() !== epoch) return "loading";
    if (gone(error)) c.update((s) => dropCollection(s, id));
    else if (isOfflineError(error) && error.code === OFFLINE_NOT_CACHED) {
      c.update((s) => ({ ...s, status: { ...s.status, [id]: "offline_not_cached" } }));
    } else c.fail("Loading the database", error);
    return c.get().status[id] ?? "loading";
  }
}

async function runEffect(c: Ctx, effect: Effect): Promise<void> {
  const scope = c.scope();
  const epoch = c.epoch();
  const id = effect.collectionId;
  try {
    if (effect.type === "rows") {
      const rows = await c.deps.api.fetchRows(scope, id, effect.ids);
      const missing = new Set<string>(effect.ids.filter((r) => !rows.some((x) => x.id === r)));
      if (c.epoch() === epoch) c.update((s) => removeRows(setRows(s, { id, rows }), missing));
    } else if (effect.type === "templates") {
      await refreshTemplates(c, id);
    } else if (effect.type === "allRows") {
      const all = await c.deps.api.fetchAllRows(scope, id);
      if (c.epoch() === epoch) c.update((s) => setRows(s, { id, rows: all.rows, replace: true }));
    } else {
      const bundle = await c.deps.api.fetchBundle(scope, id, viewHint(effect.viewId));
      // A database back from Trash was dropped as not_found: the bundle makes it readable again.
      const back = (s: DbState): DbState => (s.status[id] === "not_found" ? { ...s, status: { ...s.status, [id]: "ready" } } : s);
      if (c.epoch() === epoch) c.update((s) => back(putBundle(s, bundle)));
    }
  } catch (error) {
    if (c.epoch() !== epoch) return;
    if (gone(error)) c.update((s) => dropCollection(s, id));
    else c.fail("Refreshing the database", error);
  }
}

/** Relation cells name pages of other databases: keep those names current, and read rows that gained an unnamed link. */
function followLinks(c: Ctx, e: Parameters<DatabaseActions["applyEvent"]>[0]): void {
  relatedEvent(e, (ref) => c.deps.api.fetchRows(c.scope(), ref.collectionId, [ref.id]));
  if (e.event === "page.restored") {
    const state = c.get();
    const properties = Object.fromEntries(Object.keys(state.rowIdsByCollection).map((id) => [id, databaseSelectors.properties(state, CollectionId.parse(id))]));
    c.run(rowsNaming({ ...state, properties }, new Set([e.pageId, ...e.pageIds])).map((read) => ({ type: "rows", ...read })));
  }
  if (e.event !== "row.updated" || e.changed === undefined) return;
  const defs = databaseSelectors.properties(c.get(), e.collectionId);
  if (linksUnnamed(defs, e.changed)) c.run([{ type: "rows", collectionId: e.collectionId, ids: [e.rowId] }]);
}

/** Reads rows again for their rollups when a linked page, a relation or a property changed. */
function followRollups(c: Ctx) {
  return createRollupRefresh({
    state: () => {
      const s = c.get();
      return { ...s, properties: Object.fromEntries(Object.keys(s.rowIdsByCollection).map((id) => [id, databaseSelectors.properties(s, CollectionId.parse(id))])) };
    },
    online: () => typeof navigator === "undefined" || navigator.onLine,
    read: (collectionId, ids) => {
      const epoch = c.epoch();
      void c.deps.api.fetchRows(c.scope(), collectionId, ids).then(
        (rows) => (c.epoch() === epoch ? c.update((s) => withRollups(s, rows)) : undefined),
        () => undefined,
      );
    },
  });
}

/** Optimistic "Hide description" / "Show description"; a failed write puts the old flag back. */
function setDescriptionHidden(c: Ctx, id: CollectionId, hidden: boolean): void {
  const before = c.get().collections[id];
  if (before === undefined || (before.descriptionHidden ?? false) === hidden) return;
  const epoch = c.epoch();
  const w = c.write();
  const set = (value: boolean, version = 0): void =>
    c.update((s) => {
      const cur = s.collections[id];
      return cur === undefined ? s : { ...s, collections: { ...s.collections, [id]: { ...cur, descriptionHidden: value, version: Math.max(cur.version, version) } } };
    });
  set(hidden);
  c.update((s) => ({ ...s, pending: { ...s.pending, [w.clientMutationId]: { kind: "database.patchCollection", before: { t: "none" } } } }));
  const settle = (): void => c.update((s) => ({ ...s, pending: omit(s.pending, new Set([w.clientMutationId])) }));
  c.deps.api.patchCollection(w, id, { descriptionHidden: hidden }).then(
    (saved) => {
      if (c.epoch() !== epoch) return;
      settle();
      set(c.get().collections[id]?.descriptionHidden ?? hidden, saved.version);
    },
    (error: unknown) => {
      if (c.epoch() !== epoch) return;
      settle();
      set(before.descriptionHidden ?? false);
      c.fail(hidden ? "Hiding the description" : "Showing the description", error);
    },
  );
}

function createContext(deps: DatabaseStoreDeps, box: { state: DbState; epoch: number }, publish: (s: DbState) => void): Ctx {
  const ctx: Ctx = {
    deps,
    get: () => box.state,
    update: (fn) => publish(fn(box.state)),
    epoch: () => box.epoch,
    scope() {
      const s = box.state.scope;
      const account = s === null ? null : deps.accountIndex(s.userId);
      if (s === null || account === null) throw new ApiError("NO_SCOPE", "The database store is not bound to an account", { status: 0 });
      return { account, userId: s.userId, workspaceId: s.workspaceId };
    },
    write: () => ({ ...ctx.scope(), clientMutationId: deps.newId() }),
    fail(what, error) {
      const code = error instanceof ApiError || isOfflineError(error) ? error.code : undefined;
      publish(addNotice(box.state, { id: deps.newId(), kind: "error", message: `${what} failed${code === undefined ? "" : ` (${code})`}`, ...(code === undefined ? {} : { code }) }));
    },
    run(effects) {
      const unique = new Map(effects.map((e) => [JSON.stringify(e), e]));
      unique.forEach((e) => void runEffect(ctx, e));
    },
    viewQueues: new Map(),
    propQueues: new Map(),
    snapshots: new Map(),
    hints: new Map(),
    deferredReads: new Set(),
  };
  return ctx;
}

function collectionActions(
  c: Ctx,
): Pick<DatabaseActions, "createCollection" | "duplicateCollection" | "trashCollection" | "restoreCollection"> {
  return {
    async createCollection(input) {
      const bundle = await c.deps.api.createCollection(c.write(), input).catch((error: unknown) => {
        c.fail("Creating the database", error);
        throw error;
      });
      c.update((s) => ({ ...setRows(putBundle(s, bundle), { id: bundle.collection.id, rows: [], replace: true }), status: { ...s.status, [bundle.collection.id]: "ready" } }));
      return bundle;
    },
    async duplicateCollection(id, opts) {
      try {
        const bundle = await c.deps.api.duplicateCollection(c.write(), id, opts);
        c.update((s) => ({ ...putBundle(s, bundle), status: { ...s.status, [bundle.collection.id]: "ready" } }));
        return bundle.collection.id;
      } catch (error: unknown) {
        c.fail("Duplicating the database", error);
        return null;
      }
    },
    async trashCollection(id) {
      try {
        await c.deps.api.trashCollection(c.write(), id);
        return true;
      } catch (error: unknown) {
        c.fail("Moving the database to trash", error);
        return false;
      }
    },
    async restoreCollection(id) {
      try {
        await c.deps.api.restoreCollection(c.write(), id);
        return true;
      } catch (error: unknown) {
        c.fail("Restoring the database", error);
        return false;
      }
    },
  };
}

export function createDatabaseStore(deps: DatabaseStoreDeps) {
  const box = { state: emptyState(), epoch: 0 };
  const listeners = new Set<() => void>();
  const ctx: Ctx = createContext(deps, box, (next) => {
    box.state = next;
    listeners.forEach((l) => l());
    flushDeferredReads(ctx);
  });
  const rollups = followRollups(ctx);
  const bind: DatabaseActions["bind"] = (scope) => {
    if (scope !== null) registerQueueableKind(ROW_PATCH_KIND);
    const cur = box.state.scope;
    if (cur?.userId === scope?.userId && cur?.workspaceId === scope?.workspaceId) return;
    box.epoch += 1;
    ctx.viewQueues.forEach((q) => q.cancel());
    ctx.propQueues.forEach((q) => q.cancel());
    [ctx.viewQueues, ctx.propQueues, ctx.snapshots, ctx.hints, ctx.deferredReads].forEach((m) => m.clear());
    clearRelated(); ctx.update(() => emptyState(scope));
  };
  // A changed query lets go of the rows pinned under the previous one.
  const local = (viewId: ViewId, patch: Partial<{ search: string; quick: QuickFilterState }>): void => {
    if (patch.search !== undefined && patch.search === (ctx.get().local[viewId]?.search ?? "")) return;
    ctx.update((s) => ({ ...s, local: { ...s.local, [viewId]: { search: "", quick: {}, ...s.local[viewId], ...patch, pinned: [] } } }));
  };
  const actions: DatabaseActions = {
    bind,
    accountLost: (userId) => (box.state.scope?.userId === userId ? bind(null) : undefined),
    async loadCollection(id, opts) {
      if (opts?.viewId !== undefined) ctx.hints.set(id, opts.viewId);
      ctx.update((s) => (s.status[id] === undefined ? { ...s, status: { ...s.status, [id]: "loading" } } : s));
      return reload(ctx, id, opts?.viewId);
    },
    async listCollections(q) {
      const res = await deps.api.listCollections(ctx.scope(), q);
      return res.items;
    },
    ...collectionActions(ctx),
    ...propertyActions(ctx),
    moveProperty: (id, after) => moveProperty(ctx, id, after),
    ...otherViewActions(ctx), ...rowCoverActions(ctx), ...rowFileActions(ctx), ...templateActions(ctx),
    createRow: (ref, input = {}) => createRow(ctx, ref, input),
    patchRow: (rowId, props) => patchRow(ctx, rowId, props),
    moveRow: (rowId, request, opts) => moveRow(ctx, rowId, { ...request, opts }),
    refreshRow: (rowId) => refreshRow(ctx, rowId),
    setDescriptionHidden: (id, hidden) => setDescriptionHidden(ctx, id, hidden),
    duplicateRow: (rowId) => duplicateRow(ctx, rowId),
    trashRow: (rowId) => trashRow(ctx, rowId),
    restoreRow: (rowId, collectionId) => restoreRow(ctx, rowId, collectionId),
    showTrashedRow: (rowId, collectionId) => showTrashedRow(ctx, rowId, collectionId),
    updateView: (id, change) => updateView(ctx, id, change),
    setSearch: (viewId, search) => local(viewId, { search }), setQuick: (viewId, quick) => local(viewId, { quick }),
    dismissNotice: (id) => ctx.update((s) => ({ ...s, notices: s.notices.filter((n) => n.id !== id) })),
    applyEvent(e) {
      const applied = applyEvent(box.state, e);
      ctx.update(() => applied.state);
      ctx.run(applied.effects); followLinks(ctx, e); rollups(e);
    },
    onReset: () => Object.values(box.state.collections).forEach((c) => void Promise.all([reload(ctx, c.id, ctx.hints.get(c.id)), refreshTemplates(ctx, c.id)])),
  };
  return { getState: () => box.state, subscribe: (l: () => void) => (listeners.add(l), () => void listeners.delete(l)), actions, selectors: databaseSelectors };
}

export const databaseStore = createDatabaseStore({
  api: databaseApi,
  accountIndex: (userId) => api().accounts.indexFor(userId),
  newId: () => randomUuid(),
});
export const databaseActions = databaseStore.actions;

// Row order of the view the user is looking at, so the peek's up/down arrows can step through it. Not persisted.
let navList: RowId[] = [];
export const getNavList = (): RowId[] => navList;
export const setNavList = (ids: RowId[]): void => {
  navList = ids;
};
