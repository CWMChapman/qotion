// Row write actions: optimistic patch and trash, plus create, duplicate and restore.
import { type CollectionId, type PageId, PropertyValue, RowId, type RowProps, type ViewId } from "@tn/core/contracts";
import { statusDefaults } from "@tn/core/domain";
import { isQueuedOffline } from "../../common/api/gateway.ts";
import { ApiError } from "../../common/api/index.ts";
import { type Ctx, noPending, withPending } from "./actions.ts";
import { ROW_PATCH_KIND } from "./api.ts";
import { type DbState, addNotice, applyProps, setRows, stampEdit, trashRows, untrashRows } from "./events.ts";
import { rememberRelated } from "./relatedRefs.ts";
import { type DbRef, databaseSelectors } from "./selectors.ts";
import { templateFor } from "./templates.ts";

export function patchRow(c: Ctx, rowId: RowId, props: RowProps): void {
  const row = c.get().rows[rowId];
  // A late flush from an unmounting editor must not write to a row that is now in Trash.
  if (row === undefined || rowId in c.get().trashedRows) return;
  const parsed = Object.entries(props).map(([k, v]) => [k, PropertyValue.safeParse(v)] as const);
  const next = Object.fromEntries(parsed.flatMap(([k, r]) => (r.success ? [[k, r.data]] : [])));
  if (Object.keys(next).length !== parsed.length) return c.fail("Saving the change", new Error("invalid value"));
  const have: Record<string, PropertyValue> = row.props;
  const prev = Object.fromEntries(Object.keys(next).map((k) => [k, have[k] ?? null]));
  const w = c.write();
  const cmid = w.clientMutationId;
  const keep = new Set<string>();
  c.update((s) => withPending(applyProps(s, row, { changed: next, version: row.version, locked: keep }), cmid, { kind: ROW_PATCH_KIND, before: { t: "keys", rowId, prev } }));
  c.deps.api.patchRow(w, rowId, { props, ifMatch: row.version }).then(
    (res) => {
      if (isQueuedOffline(res)) return;
      rememberRelated(res.related);
      c.update((s) => {
        const cur = s.rows[rowId];
        const bumped = cur === undefined ? s : { ...s, rows: { ...s.rows, [rowId]: { ...cur, version: Math.max(cur.version, res.version) } } };
        const after = cur === undefined || cur.version > res.version ? bumped : stampEdit(bumped, rowId, { at: res.row.updatedAt, by: res.row.updatedBy });
        return noPending(res.overwrote.length > 0 ? addNotice(after, { id: cmid, kind: "info", message: "Your change replaced a newer edit by someone else" }) : after, cmid);
      });
    },
    (error: unknown) => {
      c.update((s) => {
        const cur = s.rows[rowId];
        return noPending(cur === undefined || s.pending[cmid] === undefined ? s : applyProps(s, cur, { changed: prev, version: cur.version, locked: keep }), cmid);
      });
      c.fail("Saving the change", error);
    },
  );
}

export function trashRow(c: Ctx, rowId: RowId): void {
  const row = c.get().rows[rowId];
  if (row === undefined) return;
  const w = c.write();
  const cmid = w.clientMutationId;
  c.update((s) => withPending(trashRows(s, [rowId]), cmid, { kind: "database.trashRow", before: { t: "trash", row } }));
  c.deps.api.trashRow(w, rowId).then(
    () => c.update((s) => noPending(s, cmid)),
    (error: unknown) => {
      c.update((s) => noPending(setRows(s, { id: row.collectionId, rows: [s.rows[rowId] ?? row] }), cmid));
      c.fail("Moving the row to trash", error);
    },
  );
}

export async function duplicateRow(c: Ctx, rowId: RowId): Promise<RowId | null> {
  const row = c.get().rows[rowId];
  const epoch = c.epoch();
  try {
    const res = await c.deps.api.duplicateRow(c.write(), rowId);
    const newId = RowId.parse(res.page.id);
    if (c.epoch() === epoch && row !== undefined) c.run([{ type: "rows", collectionId: row.collectionId, ids: [newId] }]);
    return newId;
  } catch (error) {
    c.fail("Duplicating the row", error);
    return null;
  }
}

export async function restoreRow(c: Ctx, rowId: RowId, collectionId: CollectionId): Promise<boolean> {
  const epoch = c.epoch();
  try {
    await c.deps.api.restoreRow(c.write(), rowId);
    if (c.epoch() === epoch) {
      c.update((s) => untrashRows(s, [rowId]));
      c.run([{ type: "rows", collectionId, ids: [rowId] }]);
    }
    return true;
  } catch (error) {
    c.fail("Restoring the row", error);
    return false;
  }
}

export async function showTrashedRow(c: Ctx, rowId: RowId, collectionId: CollectionId): Promise<void> {
  if (rowId in c.get().trashedRows) return;
  const epoch = c.epoch();
  const before = c.get().rows[rowId];
  try {
    const rows = await c.deps.api.fetchTrashedRow(c.scope(), collectionId, rowId);
    // The row changed while we read it (a restore refetched it): the newer copy wins.
    if (c.epoch() !== epoch || c.get().rows[rowId] !== before || rows.length === 0) return;
    c.update((s) => trashRows(setRows(s, { id: collectionId, rows }), [rowId]));
  } catch (error) {
    // The database itself is gone or in Trash: the page has no properties to show.
    if (!(error instanceof ApiError && (error.status === 404 || error.status === 403))) c.fail("Loading the row", error);
  }
}

/** Keep a row made from a view visible there, even when it misses the view's search or filter. */
function pinRow(s: DbState, viewId: ViewId, rowId: RowId): DbState {
  const local = s.local[viewId] ?? { search: "", quick: {}, pinned: [] };
  return { ...s, local: { ...s.local, [viewId]: { ...local, pinned: [...local.pinned, rowId] } } };
}

export async function createRow(c: Ctx, ref: DbRef, input: { props?: RowProps; afterRowId?: RowId | null; templateId?: PageId | null }): Promise<RowId> {
  const epoch = c.epoch();
  try {
    const { templateId: requested, ...rest } = input;
    const picked = templateFor(c, ref, requested);
    const templateId = picked instanceof Promise ? await picked : picked;
    // With a template the server fills status defaults, under the template's own values.
    const body = templateId === undefined ? { ...rest, props: { ...statusDefaults(databaseSelectors.schema(c.get(), ref.collectionId).values()), ...rest.props } } : { ...rest, templateId };
    const { row } = await c.deps.api.createRow(c.write(), ref.collectionId, body);
    if (c.epoch() === epoch) c.update((s) => pinRow(setRows(s, { id: ref.collectionId, rows: [row] }), ref.viewId, row.id));
    return row.id;
  } catch (error) {
    c.fail("Creating the row", error);
    throw error;
  }
}

const isBusy = (s: DbState, rowId: RowId): boolean => Object.values(s.pending).some((p) => "rowId" in p.before && p.before.rowId === rowId);

/** Read a row again (its page preview and "last edited" are derived on the server). Waits out a pending write. */
export function refreshRow(c: Ctx, rowId: RowId): void {
  const s = c.get();
  const row = s.rows[rowId];
  if (row === undefined || rowId in s.trashedRows) return;
  // The server says "derived" only once: read after the write settles, not over its optimistic values.
  if (isBusy(s, rowId)) {
    c.deferredReads.add(rowId);
    return;
  }
  c.run([{ type: "rows", collectionId: row.collectionId, ids: [rowId] }]);
}

/** Run after every state change: does the reads whose pending write has settled. */
export function flushDeferredReads(c: Ctx): void {
  for (const rowId of c.deferredReads) {
    if (isBusy(c.get(), rowId)) continue;
    c.deferredReads.delete(rowId);
    refreshRow(c, rowId);
  }
}
