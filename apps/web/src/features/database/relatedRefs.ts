// The pages relation values name, by row id: titles and icons the server said this user may read. Filled from
// rows reads, patch responses and the relation picker; an id missing here is shown as a page without access.
import { CollectionId, type DbEvent, type PageEvent, type PropertyDef, type RelatedRef, type Row, type RowId } from "@tn/core/contracts";
import { relatedOf } from "@tn/core/domain";

type ServerEventMessage = DbEvent | PageEvent;

// Keyed by plain string: events name pages by page id.
const refs = new Map<string, RelatedRef>();
const listeners = new Set<() => void>();
let version = 0;
let titles: { version: number; map: ReadonlyMap<RowId, string> } | undefined;

function changed(): void {
  version += 1;
  listeners.forEach((l) => l());
}

export function rememberRelated(list: readonly RelatedRef[] | undefined): void {
  let dirty = false;
  for (const ref of list ?? []) {
    const have = refs.get(ref.id);
    if (have !== undefined && have.title === ref.title && have.icon === ref.icon && have.collectionId === ref.collectionId) continue;
    refs.set(ref.id, ref);
    dirty = true;
  }
  if (dirty) changed();
}

export function forgetRelated(ids: readonly string[]): void {
  let dirty = false;
  for (const id of ids) dirty = refs.delete(id) || dirty;
  if (dirty) changed();
}

export function clearRelated(): void {
  if (refs.size === 0) return;
  refs.clear();
  changed();
}

export const relatedRef = (id: RowId): RelatedRef | undefined => refs.get(id);
export const relatedVersion = (): number => version;
export const subscribeRelated = (l: () => void): (() => void) => (listeners.add(l), () => void listeners.delete(l));

/** Titles for sorting and describing; the same map until something changes. */
export function relatedTitles(): ReadonlyMap<RowId, string> {
  if (titles?.version !== version) titles = { version, map: new Map([...refs.values()].map((r) => [r.id, r.title])) };
  return titles.map;
}

type ReadRows = (ref: RelatedRef) => Promise<readonly Row[]>;

/** Keeps the cache with /ws events: a linked page that was trashed is dropped, an edited one is read again. */
export function relatedEvent(e: ServerEventMessage, read: ReadRows): void {
  if (e.event === "page.trashed" || e.event === "page.deleted" || e.event === "page.left") {
    return forgetRelated([e.pageId, ...("pageIds" in e ? e.pageIds : [])]);
  }
  const id = e.event === "page.updated" ? e.pageId : e.event === "row.updated" ? e.rowId : null;
  const ref = id === null ? undefined : refs.get(id);
  if (ref === undefined) return;
  void read(ref).then(
    ([row]) => (row === undefined ? forgetRelated([ref.id]) : rememberRelated([{ ...ref, title: row.title, ...(row.icon === undefined ? {} : { icon: row.icon }) }])),
    () => undefined,
  );
}

type Loaded = {
  properties: Readonly<Record<string, readonly PropertyDef[]>>;
  rowIdsByCollection: Readonly<Record<string, readonly RowId[]>>;
  rows: Readonly<Partial<Record<RowId, { props: Readonly<Record<string, unknown>> }>>>;
};

/**
 * Rows to read again after `restored` pages came back from Trash: those whose relations name one of them, or link
 * into a restored database, by a page the cache cannot name.
 */
export function rowsNaming(state: Loaded, restored: ReadonlySet<string>): { collectionId: CollectionId; ids: RowId[] }[] {
  return Object.entries(state.rowIdsByCollection).flatMap(([collectionId, rowIds]) => {
    const defs = (state.properties[collectionId] ?? []).filter((d) => d.type === "relation");
    const ids = rowIds.filter((rowId) =>
      defs.some((d) => relatedOf(state.rows[rowId]?.props[d.id]).some((id) => !refs.has(id) && (restored.has(id) || restored.has(d.config.targetCollectionId)))),
    );
    return ids.length === 0 ? [] : [{ collectionId: CollectionId.parse(collectionId), ids }];
  });
}

/** True when changed relation values link a page the cache cannot name yet (a link someone else made). */
export function linksUnnamed(defs: readonly PropertyDef[], values: Readonly<Record<string, unknown>>): boolean {
  return defs.some((d) => d.type === "relation" && relatedOf(values[d.id]).some((id) => !refs.has(id)));
}
