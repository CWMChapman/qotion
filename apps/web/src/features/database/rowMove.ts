// Moving a row in the database's manual order, with the values the drop changes (board and list drag). Online only:
// offline, a drop that changes values falls back to the queueable row patch and a pure reorder is refused.
import { type PatchRowResponse, PropertyValue, type Row, type RowId, type RowProps } from "@tn/core/contracts";
import { keyBetween } from "@tn/core/domain";
import { ApiError } from "../../common/api/index.ts";
import { OFFLINE_UNSUPPORTED, isOfflineError } from "../../common/offline/errors.ts";
import { undoStack, type UndoEntry } from "../../common/undo/index.ts";
import { type Ctx, type MoveRowOptions, type MoveRowRequest, type RowAnchors, noPending, withPending } from "./actions.ts";
import { type DbState, addNotice, applyProps, hasPendingMove, stampEdit, withPosition } from "./events.ts";
import { patchRow } from "./rowActions.ts";

type Values = Record<string, PropertyValue | null>;
type Outcome = "ok" | "queued" | "failed" | "bad_anchor";
interface Write {
  rowId: RowId;
  props: Values;
  /** Absent: values only, the position stays. */
  move: RowAnchors | undefined;
}

const rowsInOrder = (s: DbState, row: Row): Row[] => (s.rowIdsByCollection[row.collectionId] ?? []).flatMap((id) => s.rows[id] ?? []);

/** True when the row already sits in that gap. */
function inPlace(s: DbState, row: Row, { afterRowId, beforeRowId }: RowAnchors): boolean {
  const rows = rowsInOrder(s, row);
  const at = rows.findIndex((r) => r.id === row.id);
  if (at < 0) return false;
  return afterRowId !== null ? rows[at - 1]?.id === afterRowId : rows[at + 1]?.id === beforeRowId;
}

/** The key the server will mint, estimated; undefined when the local neighbours cannot give one. */
function localPosition(s: DbState, row: Row, { afterRowId, beforeRowId }: RowAnchors): string | undefined {
  const others = rowsInOrder(s, row).filter((r) => r.id !== row.id);
  const after = others.find((r) => r.id === afterRowId);
  const before = others.find((r) => r.id === beforeRowId);
  if (after !== undefined && before !== undefined && after.position >= before.position) return undefined;
  try {
    if (afterRowId !== null) {
      return after === undefined ? undefined : keyBetween(after.position, others.find((r) => r.position > after.position)?.position ?? null);
    }
    if (before === undefined) return undefined;
    return keyBetween([...others].reverse().find((r) => r.position < before.position)?.position ?? null, before.position);
  } catch {
    return undefined;
  }
}

/** The values that differ from the row's (null = empty); null when one is not a property value. */
function changedValues(row: Row, props: RowProps): Values | null {
  const have: Record<string, PropertyValue> = row.props;
  const out: Values = {};
  for (const [id, raw] of Object.entries(props)) {
    const parsed = raw === null ? null : PropertyValue.safeParse(raw);
    if (parsed !== null && !parsed.success) return null;
    const value = parsed === null ? null : parsed.data;
    if (JSON.stringify(value) !== JSON.stringify(have[id] ?? null)) out[id] = value;
  }
  return out;
}

const isBadAnchor = (e: unknown): boolean =>
  e instanceof ApiError && typeof e.details === "object" && e.details !== null && "reason" in e.details && e.details.reason === "BAD_ANCHOR";

/** The optimistic state: the new values and estimated position, pending under the mutation id. */
function applyMove(s: DbState, row: Row, { cmid, props, move }: { cmid: string; props: Values; move: RowAnchors | undefined }): DbState {
  const have: Record<string, PropertyValue> = row.props;
  const prev: Values = Object.fromEntries(Object.keys(props).map((k) => [k, have[k] ?? null]));
  const position = move === undefined ? undefined : localPosition(s, row, move);
  const valued = applyProps(s, row, { changed: props, version: row.version, locked: new Set() });
  const placed = position === undefined ? valued : withPosition(valued, row.id, position);
  return withPending(placed, cmid, { kind: "database.moveRow", before: { t: "move", rowId: row.id, prev, position: row.position } });
}

/** Take the server's version, position and edit stamp, unless something newer already arrived (then `send` reads the row). */
function confirmMove(s: DbState, res: PatchRowResponse, { rowId, cmid, edited }: { rowId: RowId; cmid: string; edited: boolean }): DbState {
  const settled = noPending(s, cmid);
  const cur = settled.rows[rowId];
  if (cur === undefined || cur.version > res.version) return settled;
  let next: DbState = { ...settled, rows: { ...settled.rows, [rowId]: { ...cur, version: res.version } } };
  if (!hasPendingMove(next, rowId)) next = withPosition(next, rowId, res.row.position);
  if (edited) next = stampEdit(next, rowId, { at: res.row.updatedAt, by: res.row.updatedBy });
  return res.overwrote.length > 0 ? addNotice(next, { id: cmid, kind: "info", message: "Your change replaced a newer edit by someone else" }) : next;
}

function rollbackMove(s: DbState, rowId: RowId, cmid: string): DbState {
  const cur = s.rows[rowId];
  const before = s.pending[cmid]?.before;
  // No pending entry: the echo already confirmed the write.
  if (cur === undefined || before?.t !== "move") return noPending(s, cmid);
  const valued = noPending(applyProps(s, cur, { changed: before.prev, version: cur.version, locked: new Set() }), cmid);
  return hasPendingMove(valued, rowId) ? valued : withPosition(valued, rowId, before.position);
}

/** After the rollback: queue the values when offline, else read the row again and report. */
function recover(c: Ctx, { error, row, props, retryable }: { error: unknown; row: Row; props: Values; retryable: boolean }): Outcome {
  if (isOfflineError(error) && error.code === OFFLINE_UNSUPPORTED && Object.keys(props).length > 0) {
    patchRow(c, row.id, props);
    return "queued";
  }
  // The caller retries at once; a read in flight would overwrite that attempt.
  if (retryable && isBadAnchor(error)) return "bad_anchor";
  // Remote changes may have been skipped while the move was pending, or the anchor is stale.
  if (!isOfflineError(error)) c.run([{ type: "rows", collectionId: row.collectionId, ids: [row.id] }]);
  c.fail("Moving the row", error);
  return "failed";
}

/** Apply optimistically, send, and roll back on failure. `retryable`: a gone anchor is left to the caller. */
async function send(c: Ctx, { rowId, props, move }: Write, retryable = false): Promise<Outcome> {
  const row = c.get().rows[rowId];
  if (row === undefined || rowId in c.get().trashedRows) return "failed";
  const w = c.write();
  const cmid = w.clientMutationId;
  const epoch = c.epoch();
  c.update((s) => applyMove(s, row, { cmid, props, move }));
  const hasProps = Object.keys(props).length > 0;
  try {
    const res = await c.deps.api.moveRow(w, rowId, { ...(hasProps ? { props } : {}), ...(move === undefined ? {} : { move }) });
    // A newer remote event seen while this was pending had its position and dragged values skipped: read the row.
    const outrun = (c.get().rows[rowId]?.version ?? 0) > res.version;
    c.update((s) => confirmMove(s, res, { rowId, cmid, edited: hasProps }));
    if (outrun) c.run([{ type: "rows", collectionId: row.collectionId, ids: [rowId] }]);
    return "ok";
  } catch (error) {
    if (c.epoch() !== epoch) return "failed";
    c.update((s) => rollbackMove(s, rowId, cmid));
    return recover(c, { error, row, props, retryable });
  }
}

/** Move back to the old neighbours and values; if the old anchor is gone, try the other old neighbour. */
async function undoMove(c: Ctx, write: Write): Promise<void> {
  const { move } = write;
  const other = move !== undefined && move.afterRowId !== null && move.beforeRowId !== null;
  if ((await send(c, write, other)) !== "bad_anchor" || move === undefined) return;
  await send(c, { ...write, move: { afterRowId: null, beforeRowId: move.beforeRowId } });
}

/** The move the request asks for; undefined when it names no other row or the row is already there. */
function anchorsOf(s: DbState, row: Row, { afterRowId, beforeRowId }: MoveRowRequest): RowAnchors | undefined {
  const named = (afterRowId ?? beforeRowId) !== null && afterRowId !== row.id && beforeRowId !== row.id;
  return named && !inPlace(s, row, { afterRowId, beforeRowId }) ? { afterRowId, beforeRowId } : undefined;
}

/** The write that puts the row back where it is now. */
function reverseOf(s: DbState, row: Row, { props, move }: Write): Write {
  const rows = rowsInOrder(s, row);
  const at = rows.findIndex((r) => r.id === row.id);
  const have: Record<string, PropertyValue> = row.props;
  return {
    rowId: row.id,
    props: Object.fromEntries(Object.keys(props).map((k) => [k, have[k] ?? null])),
    move: move === undefined ? undefined : { afterRowId: rows[at - 1]?.id ?? null, beforeRowId: rows[at + 1]?.id ?? null },
  };
}

export function moveRow(c: Ctx, rowId: RowId, { opts, ...request }: MoveRowRequest & { opts?: MoveRowOptions | undefined }): void {
  const row = c.get().rows[rowId];
  if (row === undefined || rowId in c.get().trashedRows) return;
  const props = changedValues(row, request.props ?? {});
  if (props === null) return c.fail("Moving the row", new Error("invalid value"));
  const write: Write = { rowId, props, move: anchorsOf(c.get(), row, request) };
  if (write.move === undefined && Object.keys(props).length === 0) return;
  const back = reverseOf(c.get(), row, write);
  const entry: UndoEntry = {
    label: "Move row",
    pageId: rowId,
    keepOnRestore: true,
    run: () => {
      opts?.alsoUndo?.();
      return undoMove(c, back);
    },
  };
  undoStack.push(entry);
  void send(c, write).then((outcome) => {
    if (outcome === "failed") undoStack.remove(entry);
  });
}
