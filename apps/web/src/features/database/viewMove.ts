// Optimistic view reordering (`position`): applies a temporary fractional-index key, tracks `pending`,
// and reconciles with server responses or rolls back on failure without clobbering concurrent config edits.
import type { View, ViewId } from "@tn/core/contracts";
import { keysBetween } from "@tn/core/domain";
import { type Ctx, noPending, withPending } from "./actions.ts";
import { type DbState, byPosition, handDownViewRestore, hasPendingViewMove } from "./events-state.ts";

/** A position right after `afterId` (null: before the first) among sibling views without the moved view. */
export function viewPositionAfter(siblings: readonly View[], afterId: ViewId | null): string | null {
  const index = afterId === null ? -1 : siblings.findIndex((v) => v.config.id === afterId);
  if (afterId !== null && index < 0) return null;
  const prev = siblings[index]?.position ?? null;
  const next = siblings.slice(index + 1).find((v) => prev === null || v.position > prev)?.position ?? null;
  return keysBetween(prev, next, 1)[0] ?? null;
}

/** Reject no-ops (`from === to`) and out-of-bounds targets; `null` means "move to first", `undefined` means "no-op". */
export function afterViewIdForIndex(views: readonly View[], from: number, to: number): ViewId | null | undefined {
  const others = views.filter((_, i) => i !== from);
  if (from < 0 || from >= views.length || to < 0 || to > others.length || from === to) return undefined;
  return to === 0 ? null : (others[to - 1]?.config.id ?? null);
}

const moveChains = new WeakMap<Ctx, Map<ViewId, Promise<void>>>();

function enqueueViewMove(c: Ctx, id: ViewId, run: () => Promise<void>): Promise<void> {
  let map = moveChains.get(c);
  if (map === undefined) {
    map = new Map();
    moveChains.set(c, map);
  }
  const prev = map.get(id) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(run);
  const settled = next.then(
    () => {
      if (map.get(id) === settled) map.delete(id);
    },
    () => {
      if (map.get(id) === settled) map.delete(id);
    },
  );
  map.set(id, settled);
  return next;
}

function confirmViewMove(s: DbState, cmid: string, view: View): DbState {
  const wasPending = s.pending[cmid] !== undefined;
  const next = noPending(s, cmid);
  const id = view.config.id;
  const cur = next.views[id];
  // If our own WS echo already removed `cmid` and a later remote move bumped `cur.version`, keep the newer remote state.
  if (cur === undefined || (!wasPending && cur.version > view.version)) return next;
  const adopt = !hasPendingViewMove(next, id);
  const handed = handDownViewRestore(next, id, view.position);
  return {
    ...handed,
    views: {
      ...handed.views,
      [id]: { ...cur, ...(adopt ? { position: view.position } : {}), version: Math.max(cur.version, view.version) },
    },
  };
}

function rollbackViewMove(s: DbState, cmid: string, undo: { id: ViewId; prev: string }): DbState {
  const own = s.pending[cmid]?.before;
  const restore = own?.t === "viewMove" ? own.restore : undo.prev;
  const next = noPending(s, cmid);
  const cur = next.views[undo.id];
  // Only restore when no newer move for this view is still pending.
  return cur !== undefined && !hasPendingViewMove(next, undo.id)
    ? { ...next, views: { ...next.views, [undo.id]: { ...cur, position: restore } } }
    : next;
}

/** Moves view `id` after `afterId` (`null` = first). Optimistic with rollback on error; serialized per view. */
export function moveView(c: Ctx, id: ViewId, afterId: ViewId | null): Promise<void> {
  const before = c.get().views[id];
  if (before === undefined || afterId === id) return Promise.resolve();
  const siblings = Object.values(c.get().views)
    .filter((v) => v.collectionId === before.collectionId && v.hostPageId === before.hostPageId && v.config.id !== id)
    .sort(byPosition);
  const position = viewPositionAfter(siblings, afterId);
  if (position === null) return Promise.resolve();
  const epoch = c.epoch();
  const w = c.write();
  const earlier = Object.values(c.get().pending).find((p) => p.before.t === "viewMove" && p.before.viewId === id)?.before;
  const restore = earlier?.t === "viewMove" ? earlier.restore : before.position;
  c.update((s) =>
    withPending(
      { ...s, views: { ...s.views, [id]: { ...before, position } } },
      w.clientMutationId,
      { kind: "database.moveView", before: { t: "viewMove", viewId: id, restore } },
    ),
  );
  return enqueueViewMove(c, id, async () => {
    try {
      await c.viewQueues.get(id)?.flush().catch(() => undefined);
      if (c.epoch() !== epoch) return;
      const { view } = await c.deps.api.moveView(w, id, afterId);
      if (c.epoch() !== epoch) return;
      c.update((s) => confirmViewMove(s, w.clientMutationId, view));
    } catch (error) {
      if (c.epoch() !== epoch) return;
      c.update((s) => rollbackViewMove(s, w.clientMutationId, { id, prev: before.position }));
      c.fail("Moving the view", error);
    }
  });
}
