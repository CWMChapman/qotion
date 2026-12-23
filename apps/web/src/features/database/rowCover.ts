// A row's page cover and icon. The cover is optimistic, with rollback. Writes of one row go one after another, so the last one wins.
import type { PageCover, RowId } from "@tn/core/contracts";
import { type Ctx, type DatabaseActions, noPending, withPending } from "./actions.ts";
import { type DbState, setRows } from "./events.ts";

const tails = new WeakMap<Ctx, Map<RowId, Promise<unknown>>>();

function withCover(s: DbState, rowId: RowId, cover: PageCover | null): DbState {
  const row = s.rows[rowId];
  return row === undefined ? s : setRows(s, { id: row.collectionId, rows: [{ ...row, cover }] });
}

/** Drops this write. Later writes now roll back to what it left behind; with none, a refusal restores the row. */
function settle(s: DbState, rowId: RowId, write: { cmid: string; ok: boolean; next: PageCover | null; prev: PageCover | null }): DbState {
  const own = s.pending[write.cmid]?.before;
  const confirmed = write.ok ? write.next : own?.t === "cover" ? own.prev : write.prev;
  let later = false;
  const pending = Object.fromEntries(
    Object.entries(noPending(s, write.cmid).pending).map(([id, p]) => {
      if (p.before.t !== "cover" || p.before.rowId !== rowId) return [id, p];
      later = true;
      return [id, { ...p, before: { ...p.before, prev: confirmed } }];
    }),
  );
  const next = { ...s, pending };
  return write.ok || later ? next : withCover(next, rowId, confirmed);
}

/** Rejects after rolling back, so the caller can say what failed. */
export function setRowCover(c: Ctx, rowId: RowId, cover: PageCover | null): Promise<void> {
  const row = c.get().rows[rowId];
  const send = c.deps.api.setRowCover;
  if (row === undefined || rowId in c.get().trashedRows || send === undefined) return Promise.resolve();
  const w = c.write();
  const cmid = w.clientMutationId;
  const epoch = c.epoch();
  const earlier = Object.values(c.get().pending).find((p) => p.before.t === "cover" && p.before.rowId === rowId)?.before;
  const prev = earlier?.t === "cover" ? earlier.prev : (row.cover ?? null);
  c.update((s) => withCover(withPending(s, cmid, { kind: "database.setRowCover", before: { t: "cover", rowId, prev, next: cover } }), rowId, cover));
  const rows = tails.get(c) ?? new Map<RowId, Promise<unknown>>();
  tails.set(c, rows);
  const done = (rows.get(rowId) ?? Promise.resolve()).then(async () => {
    // Another account or workspace by now: nothing of this write belongs to it.
    if (c.epoch() !== epoch) return;
    const finish = (ok: boolean): void => {
      if (c.epoch() === epoch) c.update((s) => settle(s, rowId, { cmid, ok, next: cover, prev }));
    };
    try {
      await send(w, rowId, cover);
    } catch (error) {
      finish(false);
      throw error;
    }
    finish(true);
  });
  rows.set(
    rowId,
    done.catch(() => undefined),
  );
  return done;
}

function withIcon(s: DbState, rowId: RowId, icon: string | null): DbState {
  const row = s.rows[rowId];
  if (row === undefined) return s;
  const rest = { ...row };
  delete rest.icon;
  return setRows(s, { id: row.collectionId, rows: [icon === null ? rest : { ...rest, icon }] });
}

/** Optimistic; a refusal restores the old icon and rejects. */
export async function setRowIcon(c: Ctx, rowId: RowId, icon: string | null): Promise<void> {
  const row = c.get().rows[rowId];
  const send = c.deps.api.setRowIcon;
  if (row === undefined || rowId in c.get().trashedRows || send === undefined) return;
  const prev = row.icon ?? null;
  const epoch = c.epoch();
  c.update((s) => withIcon(s, rowId, icon));
  try {
    await send(c.write(), rowId, icon);
  } catch (error) {
    if (c.epoch() === epoch) c.update((s) => withIcon(s, rowId, prev));
    throw error;
  }
}

export const rowCoverActions = (c: Ctx): Pick<DatabaseActions, "setRowCover" | "setRowIcon"> => ({
  setRowCover: (rowId, cover) => setRowCover(c, rowId, cover),
  setRowIcon: (rowId, icon) => setRowIcon(c, rowId, icon),
});
