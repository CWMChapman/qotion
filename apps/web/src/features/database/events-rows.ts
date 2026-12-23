// Row appliers: property merges, edit stamps, manual order, and the row.* /ws events.
import { type DbEvent, type PropertyValue, type Row, type RowId, type UserId } from "@tn/core/contracts";
import { textFromValue } from "@tn/core/domain";
import { type Applied, type DbState, done, refetchRows, setRows } from "./events-state.ts";

/** Keys the user has an unconfirmed patch on: a remote value must not flicker over them. */
export function lockedKeys(s: DbState, rowId: RowId): Set<string> {
  const keys = Object.values(s.pending).flatMap((p) => ((p.before.t === "keys" || p.before.t === "move") && p.before.rowId === rowId ? Object.keys(p.before.prev) : []));
  return new Set(keys);
}

export interface PropsChange {
  changed: Record<string, PropertyValue>;
  version: number;
  locked: ReadonlySet<string>;
}

/** Merge values into a row (null removes), mirroring the title text; keys in `locked` keep their local value. */
export function applyProps(s: DbState, row: Row, { changed, version, locked }: PropsChange): DbState {
  const titleId = s.properties[row.collectionId]?.find((p) => p.def.type === "title")?.def.id;
  const props: Record<string, PropertyValue> = { ...row.props };
  let title = row.title;
  for (const [k, v] of Object.entries(changed)) {
    if (locked.has(k)) continue;
    if (v === null) delete props[k];
    else props[k] = v;
    if (k === titleId) title = textFromValue(v);
  }
  return { ...s, rows: { ...s.rows, [row.id]: { ...row, props, title, version } } };
}

/** A move of this row that the server has not confirmed: its local position must not be overwritten. */
export const hasPendingMove = (s: DbState, rowId: RowId): boolean => Object.values(s.pending).some((p) => p.before.t === "move" && p.before.rowId === rowId);

/** Put a row at a position; the collection's row list follows. */
export function withPosition(s: DbState, rowId: RowId, position: string): DbState {
  const row = s.rows[rowId];
  return row === undefined || row.position === position ? s : setRows(s, { id: row.collectionId, rows: [{ ...row, position }] });
}

/** Record who made the latest property write, and when. */
export function stampEdit(s: DbState, rowId: RowId, edit: { at: string; by: UserId | null }): DbState {
  const row = s.rows[rowId];
  if (row === undefined || edit.by === null) return s;
  const stamped: Row = { ...row, updatedAt: edit.at, updatedBy: edit.by, lastEditedAt: edit.at, lastEditedBy: edit.by };
  return { ...s, rows: { ...s.rows, [rowId]: stamped } };
}

type RowUpdated = Extract<DbEvent, { event: "row.updated" }>;
type RowEvent = Extract<DbEvent, { event: "row.updated" | "row.moved" }>;

/** The row a newer event applies to, or what to do instead (a missing row is read; a trashed one is read on restore). */
function staleOrMissing(s: DbState, e: RowEvent): Row | Applied {
  const row = s.rows[e.rowId];
  if (e.rowId in s.trashedRows) return done(s);
  if (row === undefined) return s.status[e.collectionId] === "ready" ? refetchRows(s, e.collectionId, [e.rowId]) : done(s);
  return e.version <= row.version ? done(s) : row;
}

const place = (s: DbState, rowId: RowId, position: string | undefined): DbState =>
  position === undefined || hasPendingMove(s, rowId) ? s : withPosition(s, rowId, position);

export function rowUpdated(s: DbState, e: RowUpdated, own: boolean): Applied {
  const row = staleOrMissing(s, e);
  if ("state" in row) return row;
  const stamped = place(stampEdit(s, row.id, { at: e.at, by: e.actor.id }), row.id, e.position);
  const current = stamped.rows[row.id] ?? row;
  if (own) return done({ ...stamped, rows: { ...stamped.rows, [row.id]: { ...current, version: e.version } } });
  const changed: Record<string, PropertyValue> = e.changed ?? {};
  const missing = e.changedIds.filter((id) => !(id in changed));
  const next = applyProps(stamped, current, { changed, version: e.version, locked: lockedKeys(s, row.id) });
  return missing.length > 0 ? refetchRows(next, e.collectionId, [e.rowId]) : done(next);
}

/** A pure move: the order changes, "last edited" does not. */
export function rowMoved(s: DbState, e: Extract<DbEvent, { event: "row.moved" }>): Applied {
  const row = staleOrMissing(s, e);
  if ("state" in row) return row;
  const next = place(s, row.id, e.position);
  const current = next.rows[row.id] ?? row;
  return done({ ...next, rows: { ...next.rows, [row.id]: { ...current, version: e.version } } });
}

export function rowCreated(s: DbState, e: Extract<DbEvent, { event: "row.created" }>): Applied {
  if (s.rows[e.rowId] !== undefined || s.status[e.collectionId] !== "ready") return done(s);
  return e.row === undefined ? refetchRows(s, e.collectionId, [e.rowId]) : done(setRows(s, { id: e.collectionId, rows: [e.row] }));
}
