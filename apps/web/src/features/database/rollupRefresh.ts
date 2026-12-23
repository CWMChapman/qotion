// Rollups are computed by the server when rows are read: this reads the affected rows again after a change in a
// linked database, a relation or a property. Debounced; offline it does nothing (a reconnect refetches anyway).
import { CollectionId, type DbEvent, type PageEvent, type PropertyDef, type Row, type RowId } from "@tn/core/contracts";
import { relatedOf } from "@tn/core/domain";

type Event = DbEvent | PageEvent;

export type RollupState = {
  properties: Readonly<Record<string, readonly PropertyDef[]>>;
  rowIdsByCollection: Readonly<Record<string, readonly RowId[]>>;
  rows: Readonly<Partial<Record<RowId, { props: Readonly<Record<string, unknown>> }>>>;
};

type Link = { property: string; target: string };

/** The relations of one database that rollups read. */
function rollupLinks(defs: readonly PropertyDef[]): Link[] {
  const used = new Set<string>(defs.flatMap((d) => (d.type === "rollup" ? [d.config.relationPropertyId] : [])));
  return defs.flatMap((d) => (d.type === "relation" && used.has(d.id) ? [{ property: d.id, target: d.config.targetCollectionId }] : []));
}

type Scope = { state: RollupState; collectionId: string; links: readonly Link[] };

/** Rows whose rollups count any of `pages`; every row for a linked database that is one of them. */
function naming({ state, collectionId, links }: Scope, pages: ReadonlySet<string>): RowId[] {
  return (state.rowIdsByCollection[collectionId] ?? []).filter((rowId) =>
    links.some((l) => pages.has(l.target) || relatedOf(state.rows[rowId]?.props[l.property]).some((id) => pages.has(id))),
  );
}

const PROPERTY_EVENTS: ReadonlySet<string> = new Set(["property.created", "property.updated", "property.deleted"]);

/** Pages that came or went: the rows linking them. */
function afterPages(scope: Scope, e: Event): RowId[] {
  if (e.event !== "page.trashed" && e.event !== "page.deleted" && e.event !== "page.left" && e.event !== "page.restored") return [];
  return naming(scope, new Set([e.pageId, ...("pageIds" in e ? e.pageIds : [])]));
}

/** A new or changed row: itself when a relation a rollup reads changed, and the rows linking it. */
function afterRow(scope: Scope, e: Event): RowId[] {
  if (e.event === "row.created") return e.collectionId === scope.collectionId ? [e.rowId] : [];
  if (e.event !== "row.updated") return afterPages(scope, e);
  const own = e.collectionId === scope.collectionId && scope.links.some((l) => e.changedIds.some((id) => id === l.property));
  return [...(own ? [e.rowId] : []), ...naming(scope, new Set([e.rowId]))];
}

/** A property change in this database or a linked one can change any of its rollups. */
function staleIn(scope: Scope, e: Event): RowId[] {
  if (!PROPERTY_EVENTS.has(e.event) || !("collectionId" in e)) return afterRow(scope, e);
  const mine = e.collectionId === scope.collectionId || scope.links.some((l) => l.target === e.collectionId);
  return mine ? [...(scope.state.rowIdsByCollection[scope.collectionId] ?? [])] : [];
}

/** The loaded rows whose rollups this event may have changed, per database. */
export function staleRollups(state: RollupState, e: Event): { collectionId: CollectionId; ids: RowId[] }[] {
  return Object.keys(state.rowIdsByCollection).flatMap((collectionId) => {
    const defs = state.properties[collectionId] ?? [];
    if (!defs.some((d) => d.type === "rollup")) return [];
    // A relation that is gone still has rollups to blank: property events reach those through `collectionId`.
    const ids = staleIn({ state, collectionId, links: rollupLinks(defs) }, e);
    return ids.length === 0 ? [] : [{ collectionId: CollectionId.parse(collectionId), ids }];
  });
}

export type RollupRefreshDeps = {
  state: () => RollupState;
  read: (collectionId: CollectionId, ids: RowId[]) => void;
  online: () => boolean;
};

export const ROLLUP_DEBOUNCE_MS = 300;

export function createRollupRefresh(deps: RollupRefreshDeps): (e: Event) => void {
  const pending = new Map<CollectionId, Set<RowId>>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = (): void => {
    timer = undefined;
    const batch = [...pending];
    pending.clear();
    if (!deps.online()) return;
    for (const [collectionId, ids] of batch) deps.read(collectionId, [...ids]);
  };
  return (e) => {
    for (const { collectionId, ids } of staleRollups(deps.state(), e)) {
      const set = pending.get(collectionId) ?? new Set<RowId>();
      ids.forEach((id) => set.add(id));
      pending.set(collectionId, set);
    }
    if (pending.size > 0 && timer === undefined) timer = setTimeout(flush, ROLLUP_DEBOUNCE_MS);
  };
}

/** Takes only the rollups of a re-read: values being edited here stay as they are. */
export function withRollups<T extends { rows: Readonly<Record<string, Row>> }>(state: T, rows: readonly Row[]): T {
  const merged: Record<string, Row> = { ...state.rows };
  for (const row of rows) {
    const have = merged[row.id];
    if (have !== undefined) merged[row.id] = { ...have, rollups: row.rollups };
  }
  return { ...state, rows: merged };
}
