// Database store state and the pure /ws reducer. The state types live here (not in store.ts) so
// the reducer and the store do not import each other. `applyEvent` never fetches: it returns the new state plus
// the refetches the store should run.
import { type CollectionBundle, CollectionId, type DbEvent, type PageEvent, type Property, type Row, type RowId, type View, type ViewId } from "@tn/core/contracts";
import type { DbMutationKind } from "./api.ts";
import { rowCreated, rowMoved, rowUpdated } from "./events-rows.ts";
import {
  type Applied,
  type DbState,
  type Effect,
  type ServerEventMessage,
  byPosition,
  done,
  handDownViewRestore,
  hasPendingViewMove,
  omit,
  refetchRows,
  removeRows,
} from "./events-state.ts";

export { applyProps, hasPendingMove, stampEdit, withPosition, type PropsChange } from "./events-rows.ts";
export { addNotice, byPosition, emptyState, omit, removeRows, setRows } from "./events-state.ts";
export type { Applied, Before, DbState, Effect, LoadStatus, LocalView, Notice, Pending, ServerEventMessage } from "./events-state.ts";

/** Take rows out of every view but keep their data, so a trashed row page can still show it. */
export function trashRows(s: DbState, ids: readonly RowId[]): DbState {
  const rows = ids.flatMap((id) => s.rows[id] ?? []);
  const next = removeRows(s, new Set(rows.map((r) => r.id)));
  return { ...next, rows: s.rows, trashedRows: { ...s.trashedRows, ...Object.fromEntries(rows.map((r) => [r.id, r.collectionId])) } };
}

export const untrashRows = (s: DbState, ids: readonly RowId[]): DbState => ({ ...s, trashedRows: omit(s.trashedRows, new Set(ids)) });

/** Forget a collection's data; the status becomes not_found so a screen can say so. */
export function dropCollection(s: DbState, id: CollectionId): DbState {
  const viewIds = new Set(Object.values(s.views).filter((v) => v.collectionId === id).map((v) => v.config.id));
  const trashed = Object.values(s.rows).filter((r) => r.collectionId === id && r.id in s.trashedRows);
  const templates = Object.values(s.rows).filter((r) => r.collectionId === id && r.id in s.templateRows);
  const rowIds = new Set([...(s.rowIdsByCollection[id] ?? []), ...[...trashed, ...templates].map((r) => r.id)]);
  const next = removeRows(s, rowIds);
  return {
    ...next,
    status: { ...s.status, [id]: "not_found" },
    collections: omit(s.collections, new Set([id])),
    properties: omit(s.properties, new Set([id])),
    rowIdsByCollection: omit(next.rowIdsByCollection, new Set([id])),
    views: omit(s.views, viewIds),
    local: omit(s.local, viewIds),
    templates: omit(s.templates, new Set([id])),
    templateRows: omit(s.templateRows, new Set(templates.map((r) => r.id))),
  };
}

/** Replace the views of the host sets the bundle covers, the collection and its properties. */
export function putBundle(s: DbState, b: CollectionBundle): DbState {
  const id = b.collection.id;
  const hosts = new Set(b.views.map((v) => v.hostPageId));
  const gone = new Set(Object.values(s.views).filter((v) => v.collectionId === id && (hosts.has(v.hostPageId) || (b.views.length === 0 && v.hostPageId === null))).map((v) => v.config.id));
  const views = { ...omit(s.views, gone), ...Object.fromEntries(b.views.map((v) => [v.config.id, v])) };
  const properties = [...b.properties].sort(byPosition);
  return { ...s, collections: { ...s.collections, [id]: b.collection }, properties: { ...s.properties, [id]: properties }, views };
}

export const upsertProperty = (s: DbState, p: Property): DbState => ({
  ...s,
  properties: { ...s.properties, [p.collectionId]: [...(s.properties[p.collectionId] ?? []).filter((x) => x.def.id !== p.def.id), p].sort(byPosition) },
});

function bumpCollection(s: DbState, id: CollectionId, version: number): DbState {
  const c = s.collections[id];
  return c === undefined || c.version >= version ? s : { ...s, collections: { ...s.collections, [id]: { ...c, version } } };
}

const isPageEvent = (m: ServerEventMessage): m is PageEvent => m.event.startsWith("page.");
const refetchBundle = (s: DbState, collectionId: CollectionId, viewId?: ViewId): Applied =>
  done(s, [{ type: "bundle", collectionId, ...(viewId === undefined ? {} : { viewId }) }]);

type PropertyEvent = Extract<DbEvent, { event: "property.created" | "property.updated" }>;
function propertyChanged(s: DbState, e: PropertyEvent): Applied {
  const list = s.properties[e.collectionId];
  if (list === undefined) return done(s);
  const known = list.find((p) => p.def.id === e.propertyId);
  const effects: Effect[] = e.valuesConverted ? [{ type: "allRows", collectionId: e.collectionId }] : [];
  const next = bumpCollection(s, e.collectionId, e.collectionVersion);
  if (known !== undefined && e.version <= known.version) return done(next, effects);
  if (e.property === undefined) return done(next, [{ type: "bundle", collectionId: e.collectionId }, ...effects]);
  return done(upsertProperty(next, e.property), effects);
}

type ViewEvent = Extract<DbEvent, { event: "view.created" | "view.updated" }>;

function refetchHostView(s: DbState, e: ViewEvent, known: View | undefined): Applied {
  const sibling = Object.values(s.views).find((v) => v.collectionId === e.collectionId && v.hostPageId === e.hostPageId);
  return known === undefined && sibling === undefined ? done(s) : refetchBundle(s, e.collectionId, known?.config.id ?? sibling?.config.id);
}

function ownViewEcho(s: DbState, e: ViewEvent, args: { known: View; ownKind: DbMutationKind }): Applied {
  const { known, ownKind } = args;
  const adoptPosition = ownKind === "database.moveView" && e.view !== undefined && !hasPendingViewMove(s, e.viewId);
  const position = adoptPosition && e.view !== undefined ? e.view.position : known.position;
  const base = ownKind === "database.moveView" && e.view !== undefined ? handDownViewRestore(s, e.viewId, e.view.position) : s;
  return done({ ...base, views: { ...base.views, [e.viewId]: { ...known, position, version: e.version } } });
}

function viewChanged(s: DbState, e: ViewEvent, ownKind: DbMutationKind | undefined): Applied {
  const known = s.views[e.viewId];
  if (known !== undefined && e.version <= known.version) return done(s);
  // Own echo: adopt the server version (and position if this was a moveView with no newer move pending)
  // while keeping the local config. View writes are queued and coalesced, so an echo may belong to an older edit.
  if (ownKind !== undefined && known !== undefined) return ownViewEcho(s, e, { known, ownKind });
  if (e.hostPageId !== null) return refetchHostView(s, e, known);
  if (s.status[e.collectionId] !== "ready") return done(s);
  if (e.view === undefined) return refetchBundle(s, e.collectionId);
  const pendingMove = known !== undefined && hasPendingViewMove(s, e.viewId);
  const base = pendingMove ? handDownViewRestore(s, e.viewId, e.view.position) : s;
  const next: View = pendingMove ? { ...e.view, position: known.position } : e.view;
  return done({ ...base, views: { ...base.views, [e.viewId]: next } });
}

function collectionUpdated(s: DbState, e: Extract<DbEvent, { event: "collection.updated" }>, own: boolean): Applied {
  const c = s.collections[e.collectionId];
  if (c === undefined || e.version <= c.version) return done(s);
  const { description, descriptionHidden } = e;
  if (description === undefined && descriptionHidden === undefined) return refetchBundle(s, e.collectionId);
  // Own echo of a hide/show toggle: a later toggle may already be applied locally, so only the version is adopted.
  const patch = own ? {} : { ...(description === undefined ? {} : { description }), ...(descriptionHidden === undefined ? {} : { descriptionHidden }) };
  return done({ ...s, collections: { ...s.collections, [c.id]: { ...c, ...patch, version: e.version } } });
}

/** Someone else changed the templates: "For all views" also rewrites views without a view event. */
function templatesChanged(s: DbState, e: Extract<DbEvent, { event: "collection.templates_changed" }>, own: boolean): Applied {
  const next = bumpCollection(s, e.collectionId, e.version);
  if (own || s.status[e.collectionId] !== "ready") return done(next);
  return done(next, [{ type: "templates", collectionId: e.collectionId }, { type: "bundle", collectionId: e.collectionId }]);
}

function propertyDeleted(s: DbState, e: Extract<DbEvent, { event: "property.deleted" }>): Applied {
  const list = (s.properties[e.collectionId] ?? []).filter((p) => p.def.id !== e.propertyId);
  return done(bumpCollection({ ...s, properties: { ...s.properties, [e.collectionId]: list } }, e.collectionId, e.collectionVersion));
}

function applySchemaEvent(s: DbState, e: Exclude<DbEvent, { event: "row.created" | "row.updated" | "row.moved" | "collection.updated" | "collection.templates_changed" }>, ownKind: DbMutationKind | undefined): Applied {
  switch (e.event) {
    case "property.created":
    case "property.updated":
      return propertyChanged(s, e);
    case "property.deleted":
      return propertyDeleted(s, e);
    case "view.created":
    case "view.updated":
      return viewChanged(s, e, ownKind);
    case "view.deleted":
      return done({ ...s, views: omit(s.views, new Set([e.viewId])), local: omit(s.local, new Set([e.viewId])) });
  }
}

function applyDbEvent(s: DbState, e: DbEvent, ownKind: DbMutationKind | undefined): Applied {
  const own = ownKind !== undefined;
  switch (e.event) {
    case "row.created":
      return rowCreated(s, e);
    case "row.updated":
      return rowUpdated(s, e, own);
    case "row.moved":
      return rowMoved(s, e);
    case "collection.updated":
      return collectionUpdated(s, e, own);
    case "collection.templates_changed":
      return templatesChanged(s, e, own);
    default:
      return applySchemaEvent(s, e, ownKind);
  }
}

const loadedCollection = (s: DbState, id: string): CollectionId | undefined => {
  const parsed = CollectionId.safeParse(id);
  return parsed.success && s.status[parsed.data] !== undefined ? parsed.data : undefined;
};
const reload = (id: CollectionId): Effect[] => [{ type: "bundle", collectionId: id }, { type: "allRows", collectionId: id }];

interface Touched {
  loaded: CollectionId[];
  rows: Row[];
}
function touched(s: DbState, e: PageEvent): Touched {
  const more = "pageIds" in e ? e.pageIds : "movedIds" in e ? e.movedIds : [];
  const ids = new Set<string>([e.pageId, ...more]);
  return { loaded: [...ids].flatMap((id) => loadedCollection(s, id) ?? []), rows: Object.values(s.rows).filter((r) => ids.has(r.id)) };
}

function pageRestored(s: DbState, e: Extract<PageEvent, { event: "page.restored" }>, t: Touched): Applied {
  const parent = e.parentType === "collection" && e.parentPageId !== null ? loadedCollection(s, e.parentPageId) : undefined;
  const back = t.rows.filter((r) => r.id in s.trashedRows);
  const refetch = back.map((r): Effect => ({ type: "rows", collectionId: r.collectionId, ids: [r.id] }));
  const next = untrashRows(s, back.map((r) => r.id));
  return done(next, [...[...new Set([...t.loaded, ...(parent === undefined ? [] : [parent])])].flatMap(reload), ...refetch]);
}

function applyPageEvent(s: DbState, e: PageEvent): Applied {
  const t = touched(s, e);
  switch (e.event) {
    case "page.trashed":
    case "page.deleted":
      return done(t.loaded.reduce(dropCollection, trashRows(s, t.rows.map((r) => r.id))));
    case "page.left":
      return done(t.loaded.reduce(dropCollection, removeRows(s, new Set(t.rows.map((r) => r.id)))));
    case "page.restored":
      return pageRestored(s, e, t);
    case "page.moved":
      return done(s, [...t.loaded.flatMap(reload), ...t.rows.filter((r) => !(r.id in s.trashedRows)).map((r): Effect => ({ type: "rows", collectionId: r.collectionId, ids: [r.id] }))]);
    case "page.updated": {
      const row = s.rows[e.pageId];
      return row !== undefined && !(row.id in s.trashedRows) && e.version > row.version ? refetchRows(s, row.collectionId, [row.id]) : done(s);
    }
    case "page.created":
      return done(s);
  }
}

/** Apply one /ws event. A write the user made themselves (its mutation id is pending) is an echo: pending drops. */
export function applyEvent(state: DbState, msg: ServerEventMessage): Applied {
  const pending = msg.clientMutationId !== undefined ? state.pending[msg.clientMutationId] : undefined;
  const ownKind = pending?.kind;
  const s = pending !== undefined && msg.clientMutationId !== undefined ? { ...state, pending: omit(state.pending, new Set([msg.clientMutationId])) } : state;
  return isPageEvent(msg) ? applyPageEvent(s, msg) : applyDbEvent(s, msg, ownKind);
}
