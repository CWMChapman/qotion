// Database store state types and the pure row-list helpers shared by the /ws reducer files (events.ts, events-rows.ts).
import {
  type Collection,
  type CollectionId,
  type DbEvent,
  type ListTemplatesResponse,
  type PageCover,
  type PageEvent,
  type Property,
  type PropertyId,
  type PropertyValue,
  type Row,
  type RowId,
  type View,
  type ViewId,
  type UserId,
  type WorkspaceId,
} from "@tn/core/contracts";
import { type QuickFilterState } from "@tn/core/domain";
import type { DbMutationKind } from "./api.ts";

export type ServerEventMessage = PageEvent | DbEvent;
export type LoadStatus = "loading" | "ready" | "not_found" | "offline_not_cached";
export interface LocalView {
  search: string;
  quick: QuickFilterState;
  /** Rows created from this view: shown even when they miss its query, until the query changes. */
  pinned: RowId[];
}
export type Before =
  | { t: "keys"; rowId: RowId; prev: Record<PropertyId, PropertyValue> }
  | { t: "trash"; row: Row }
  | { t: "view"; view: View }
  | { t: "viewMove"; viewId: ViewId; restore: string }
  | { t: "move"; rowId: RowId; prev: Record<PropertyId, PropertyValue | null>; position: string }
  | { t: "cover"; rowId: RowId; prev: PageCover | null; next: PageCover | null }
  | { t: "none" };
export interface Pending {
  kind: DbMutationKind;
  before: Before;
}
export interface Notice {
  id: string;
  kind: "info" | "error";
  message: string;
  code?: string;
}
export interface DbState {
  scope: { userId: UserId; workspaceId: WorkspaceId } | null;
  status: Record<CollectionId, LoadStatus>;
  collections: Record<CollectionId, Collection>;
  properties: Record<CollectionId, Property[]>;
  views: Record<ViewId, View>;
  rows: Record<RowId, Row>;
  rowIdsByCollection: Record<CollectionId, RowId[]>;
  local: Record<ViewId, LocalView>;
  /** Rows in Trash that stay in `rows` (their page still shows them) but in no view. */
  trashedRows: Record<RowId, CollectionId>;
  /** Database templates by collection, read when a view with a "New" button shows. */
  templates: Record<CollectionId, ListTemplatesResponse>;
  /** Templates open as pages: their values live in `rows`, but they are in no view. */
  templateRows: Record<RowId, CollectionId>;
  pending: Record<string, Pending>;
  notices: Notice[];
}
export type Effect =
  | { type: "bundle"; collectionId: CollectionId; viewId?: ViewId }
  | { type: "rows"; collectionId: CollectionId; ids: RowId[] }
  | { type: "allRows"; collectionId: CollectionId }
  | { type: "templates"; collectionId: CollectionId };
export interface Applied {
  state: DbState;
  effects: Effect[];
}

export const emptyState = (scope: DbState["scope"] = null): DbState => ({
  scope, status: {}, collections: {}, properties: {}, views: {}, rows: {}, rowIdsByCollection: {}, local: {}, trashedRows: {}, templates: {}, templateRows: {}, pending: {}, notices: [],
});

export function omit<V>(rec: Record<string, V>, drop: ReadonlySet<string>): Record<string, V> {
  return Object.fromEntries(Object.entries(rec).filter(([k]) => !drop.has(k)));
}

export const byPosition = (a: { position: string }, b: { position: string }): number => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0);

export const addNotice = (s: DbState, n: Notice): DbState => ({ ...s, notices: [...s.notices, n] });

/** Rows of one collection in position order. */
export function setRows(s: DbState, input: { id: CollectionId; rows: readonly Row[]; replace?: boolean }): DbState {
  const { id, rows, replace = false } = input;
  const merged: Record<string, Row> = { ...(replace ? omit(s.rows, new Set(s.rowIdsByCollection[id] ?? [])) : s.rows), ...Object.fromEntries(rows.map((r) => [r.id, r])) };
  // A refetch must not flip a cover that is still being written.
  for (const { before } of Object.values(s.pending)) {
    if (before.t !== "cover") continue;
    const row = merged[before.rowId];
    if (row !== undefined) merged[before.rowId] = { ...row, cover: before.next };
  }
  const trashedRows = omit(s.trashedRows, new Set(rows.map((r) => r.id)));
  const ids = Object.values(merged).filter((r) => r.collectionId === id && !(r.id in trashedRows) && !(r.id in s.templateRows)).sort(byPosition).map((r) => r.id);
  return { ...s, trashedRows, rows: merged, rowIdsByCollection: { ...s.rowIdsByCollection, [id]: ids } };
}

export function removeRows(s: DbState, drop: ReadonlySet<string>): DbState {
  const lists = Object.fromEntries(Object.entries(s.rowIdsByCollection).map(([k, ids]) => [k, ids.filter((i) => !drop.has(i))]));
  const pending = Object.fromEntries(Object.entries(s.pending).filter(([, p]) => !("rowId" in p.before && drop.has(p.before.rowId))));
  return { ...s, rows: omit(s.rows, drop), rowIdsByCollection: lists, pending, trashedRows: omit(s.trashedRows, drop) };
}

export const hasPendingViewMove = (s: DbState, viewId: ViewId): boolean =>
  Object.values(s.pending).some((p) => p.kind === "database.moveView" && p.before.t === "viewMove" && p.before.viewId === viewId);

/** Pending moves of view `id` now roll back to `restore` (a server-minted position). */
export function handDownViewRestore(s: DbState, id: ViewId, restore: string): DbState {
  const pending = Object.fromEntries(
    Object.entries(s.pending).map(([k, p]) => [k, p.before.t === "viewMove" && p.before.viewId === id ? { ...p, before: { ...p.before, restore } } : p]),
  );
  return { ...s, pending };
}

export const done = (state: DbState, effects: Effect[] = []): Applied => ({ state, effects });
export const refetchRows = (s: DbState, collectionId: CollectionId, ids: RowId[]): Applied => done(s, [{ type: "rows", collectionId, ids }]);
