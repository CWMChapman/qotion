// Selectors: pure functions of state, memoised on the state parts they read so references stay stable.
import {
  type Collection,
  type CollectionBundle,
  type CollectionId,
  type Property,
  type PropertyDef,
  type PropertyId,
  type Row,
  type RowId,
  type View,
  type ViewConfigParsed,
  type ViewId,
  parsePropertyDef,
  parseViewConfig,
} from "@tn/core/contracts";
import { type Group, type QueryContext, type QueryRow, type Schema, dayKeyInZone, groupRows, quickFiltersToGroup, richTextFromPlain, runQuery, schemaOf } from "@tn/core/domain";
import { type DbState, type LoadStatus, type LocalView, type Notice, byPosition } from "./events.ts";

export interface DbRef {
  collectionId: CollectionId;
  viewId: ViewId;
}
interface ViewResult {
  rows: QueryRow[];
  groups: Group[];
}
interface CacheEntry {
  rows: Row[];
  props: Property[];
  view: View;
  local: LocalView | undefined;
  day: string;
  people: QueryContext["people"];
  me: QueryContext["me"];
  related: QueryContext["related"];
  result: ViewResult;
}
const NO_LOCAL: LocalView = { search: "", quick: {}, pinned: [] };
const NO_RESULT: ViewResult = { rows: [], groups: [] };
const defsOf = new WeakMap<Property[], PropertyDef[]>();
const schemaCache = new WeakMap<Property[], Schema>();
const queryRows = new WeakMap<Row, QueryRow>();
const parsedViews = new WeakMap<View, ViewConfigParsed | null>();
const viewResults = new Map<ViewId, CacheEntry>();

function memo<K extends object, V>(cache: WeakMap<K, V>, key: K, make: () => V): V {
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const made = make();
  cache.set(key, made);
  return made;
}

/** A row as the query engine reads it; a row missing its title value reads the plain-text mirror . */
function toQueryRow(row: Row, titleId: PropertyId | undefined): QueryRow {
  return memo(queryRows, row, () => ({
    id: row.id,
    createdTime: row.createdAt,
    createdBy: row.createdBy,
    // Rows cached offline from an older server have no lastEdited fields.
    lastEditedTime: row.lastEditedAt ?? row.updatedAt,
    lastEditedBy: row.lastEditedBy ?? row.updatedBy,
    props: titleId === undefined || row.props[titleId] !== undefined ? row.props : { ...row.props, [titleId]: richTextFromPlain(row.title) },
    computed: row.rollups,
  }));
}

// One empty list for every unloaded database: the selectors memoise by identity, and a trashed row can be in the store before its database.
const NO_PROPERTIES: Property[] = [];
const propertiesOf = (s: DbState, id: CollectionId): Property[] => s.properties[id] ?? NO_PROPERTIES;
function parsedView(view: View): ViewConfigParsed | null {
  return memo(parsedViews, view, () => {
    try {
      return parseViewConfig(view.config);
    } catch {
      return null;
    }
  });
}

/** By content: each minute's context carries a new map, and views holding different ones must not evict each other for ever. */
function samePeople(a: ReadonlyMap<string, string> | undefined, b: ReadonlyMap<string, string> | undefined): boolean {
  return a === b || (a !== undefined && b !== undefined && a.size === b.size && [...a].every(([id, name]) => b.get(id) === name));
}

function sameInputs(hit: CacheEntry | undefined, now: Omit<CacheEntry, "result">): hit is CacheEntry {
  return (
    hit !== undefined && hit.props === now.props && hit.view === now.view && hit.local === now.local && hit.day === now.day &&
    hit.me === now.me && samePeople(hit.people, now.people) && samePeople(hit.related, now.related) &&
    hit.rows.length === now.rows.length && hit.rows.every((r, i) => r === now.rows[i])
  );
}

/** Rows made from this view that its query leaves out go last, in the order they were made. */
function withPinned(matched: QueryRow[], all: readonly QueryRow[], pinned: readonly RowId[]): QueryRow[] {
  if (pinned.length === 0) return matched;
  const shown = new Set<string>(matched.map((r) => r.id));
  return [...matched, ...pinned.flatMap((id) => (shown.has(id) ? [] : (all.find((r) => r.id === id) ?? [])))];
}

function computeView(s: DbState, ref: DbRef, ctx: QueryContext): ViewResult {
  const view = s.views[ref.viewId];
  const config = view === undefined ? null : parsedView(view);
  if (view === undefined || config === null) return NO_RESULT;
  const props = propertiesOf(s, ref.collectionId);
  const rows = (s.rowIdsByCollection[ref.collectionId] ?? []).flatMap((id) => s.rows[id] ?? []);
  const inputs = { rows, props, view, local: s.local[ref.viewId], day: dayKeyInZone(ctx.now, ctx.zone), people: ctx.people, me: ctx.me, related: ctx.related };
  const hit = viewResults.get(ref.viewId);
  if (sameInputs(hit, inputs)) return hit.result;
  const schema = memo(schemaCache, props, () => schemaOf(props.map((p) => parsePropertyDef(p.def))));
  const titleId = props.find((p) => p.def.type === "title")?.def.id;
  const local = inputs.local ?? NO_LOCAL;
  const all = rows.map((r) => toQueryRow(r, titleId));
  const matched = runQuery(all, schema, {
    filter: config.filter,
    quick: quickFiltersToGroup(config.quickFilters, local.quick),
    search: local.search,
    sorts: config.sorts,
    ctx,
  });
  const found = withPinned(matched, all, local.pinned);
  const result = { rows: found, groups: config.group === undefined ? [] : groupRows(found, config.group, { schema, zone: ctx.zone }) };
  viewResults.set(ref.viewId, { ...inputs, result });
  return result;
}

const bundleCache = new Map<CollectionId, { collection: Collection; properties: Property[] | undefined; views: DbState["views"]; out: CollectionBundle }>();
const siblingsCache = new Map<ViewId, { views: DbState["views"]; out: View[] }>();
export const databaseSelectors = {
  status: (s: DbState, id: CollectionId): LoadStatus | undefined => s.status[id],
  view: (s: DbState, viewId: ViewId): View | undefined => s.views[viewId],
  properties: (s: DbState, id: CollectionId): PropertyDef[] => memo(defsOf, propertiesOf(s, id), () => propertiesOf(s, id).map((p) => p.def)),
  schema: (s: DbState, id: CollectionId): Schema => memo(schemaCache, propertiesOf(s, id), () => schemaOf(propertiesOf(s, id).map((p) => parsePropertyDef(p.def)))),
  row: (s: DbState, rowId: RowId): Row | undefined => s.rows[rowId],
  rowCollection: (s: DbState, rowId: RowId): CollectionId | undefined => s.rows[rowId]?.collectionId,
  isRowTrashed: (s: DbState, rowId: RowId): boolean => rowId in s.trashedRows,
  viewRows: (s: DbState, ref: DbRef, ctx: QueryContext): QueryRow[] => computeView(s, ref, ctx).rows,
  groups: (s: DbState, ref: DbRef, ctx: QueryContext): Group[] => computeView(s, ref, ctx).groups,
  notices: (s: DbState): Notice[] => s.notices,
  bundle(s: DbState, id: CollectionId): CollectionBundle | undefined {
    const collection = s.collections[id];
    if (collection === undefined) return undefined;
    const hit = bundleCache.get(id);
    if (hit?.collection === collection && hit.properties === s.properties[id] && hit.views === s.views) return hit.out;
    const out = { collection, properties: propertiesOf(s, id), views: Object.values(s.views).filter((v) => v.collectionId === id).sort(byPosition) };
    bundleCache.set(id, { collection, properties: s.properties[id], views: s.views, out });
    return out;
  },
  siblings(s: DbState, viewId: ViewId): View[] {
    const hit = siblingsCache.get(viewId);
    if (hit?.views === s.views) return hit.out;
    const self = s.views[viewId];
    const out = self === undefined ? [] : Object.values(s.views).filter((v) => v.collectionId === self.collectionId && v.hostPageId === self.hostPageId).sort(byPosition);
    siblingsCache.set(viewId, { views: s.views, out });
    return out;
  },
};
