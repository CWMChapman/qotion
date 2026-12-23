import { isServerReachable, subscribeReachable } from "../../common/offline/connectivity.ts";
import type { FailedItem } from "../../common/offline/db.ts";
import {
  getPending,
  onUpdateRequired,
  type PendingState,
  subscribePending,
} from "../../common/offline/pending.ts";

/** How long pending edits stay quiet before the pill says "Syncing N…". */
export const SYNC_QUIET_MS = 15_000;

export interface OfflineState {
  online: boolean;
  /** False while the browser is online but the server cannot be reached. */
  reachable: boolean;
  pending: number;
  failed: readonly FailedItem[];
  overwrote: number;
  updateRequired: boolean;
  /** True once pending edits have been quiet for `SYNC_QUIET_MS` (typing hides the pill again). */
  overdue: boolean;
}

export interface OfflineStoreOptions {
  isOnline?: () => boolean;
  subscribeOnline?: (onChange: (online: boolean) => void) => () => void;
  isReachable?: () => boolean;
  subscribeReachable?: (listener: () => void) => () => void;
  getPending?: () => PendingState;
  subscribePending?: (listener: () => void) => () => void;
  onUpdateRequired?: (listener: () => void) => () => void;
  /** Milliseconds since the epoch. */
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (handle: ReturnType<typeof setTimeout>) => void;
  /** Calls `onInput` for each keystroke (document `keydown` and `beforeinput`, capture phase). */
  subscribeInput?: (onInput: () => void) => () => void;
}

export interface OfflineStore {
  getState(): OfflineState;
  subscribe(listener: () => void): () => void;
  dispose(): void;
}

/** Exact indicator pill label, or `null` when online with nothing pending. */
export function indicatorLabel(
  state: Pick<OfflineState, "online" | "pending"> & Partial<Pick<OfflineState, "reachable" | "overdue">>,
): string | null {
  if (!state.online) {
    return state.pending > 0 ? `Offline · ${state.pending} pending` : "Offline";
  }
  if (state.reachable === false) {
    const label = "Can't reach the server · Reconnecting…";
    return state.pending > 0 ? `${label} · ${state.pending} pending` : label;
  }
  // While typing, pending edits are not "overdue": the pill stays hidden until the quiet period passes.
  return state.pending > 0 && state.overdue === true ? `Syncing ${state.pending}…` : null;
}

/**
 * The failures that belong to the account and workspace on screen. While either is unknown (account switch,
 * workspace load) nothing is shown; legacy items without a `userId` count for their workspace.
 */
export function failedInScope(
  failed: readonly FailedItem[],
  scope: { userId: string | null; workspaceId: string | null },
): readonly FailedItem[] {
  const { userId, workspaceId } = scope;
  if (userId === null || workspaceId === null) return [];
  return failed.filter(
    (item) => (item.userId === undefined || item.userId === userId) && item.workspaceId === workspaceId,
  );
}

function defaultIsOnline(): boolean {
  return typeof navigator !== "undefined" ? navigator.onLine : true;
}

function defaultSubscribeOnline(onChange: (online: boolean) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handleOnline = () => onChange(true);
  const handleOffline = () => onChange(false);
  window.addEventListener("online", handleOnline);
  window.addEventListener("offline", handleOffline);
  return () => {
    window.removeEventListener("online", handleOnline);
    window.removeEventListener("offline", handleOffline);
  };
}

function defaultSubscribeInput(onInput: () => void): () => void {
  if (typeof document === "undefined") return () => {};
  document.addEventListener("keydown", onInput, true);
  document.addEventListener("beforeinput", onInput, true);
  return () => {
    document.removeEventListener("keydown", onInput, true);
    document.removeEventListener("beforeinput", onInput, true);
  };
}

function readPendingSnapshot(read: () => PendingState): Pick<OfflineState, "pending" | "failed" | "overwrote"> {
  const next = read();
  return {
    pending: next.outbox + next.docs,
    failed: next.failed,
    overwrote: next.overwrote,
  };
}

interface SyncTrackerOptions {
  now: () => number;
  setTimer: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer: (handle: ReturnType<typeof setTimeout>) => void;
  pending: () => number;
  online: () => boolean;
  reachable: () => boolean;
  overdue: () => boolean;
  setOverdue: (overdue: boolean) => void;
}

interface SyncTracker {
  /** The pending count changed from `previous` to the current one. */
  pendingChanged(previous: number): void;
  /** A keystroke arrived: hide the pill and restart the quiet window. */
  input(): void;
  /** Recomputes the deadline after online/reachable changes. */
  refresh(): void;
  dispose(): void;
}

/** Owns the quiet-window clock: when the pending count started, the last keystroke, and the one timer. */
function createSyncTracker(opts: SyncTrackerOptions): SyncTracker {
  let pendingSince: number | null = opts.pending() > 0 ? opts.now() : null;
  let lastInputAt: number | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clear = (): void => {
    if (timer === null) return;
    opts.clearTimer(timer);
    timer = null;
  };

  const refresh = (): void => {
    clear();
    if (opts.pending() === 0 || !opts.online() || !opts.reachable()) {
      if (opts.overdue()) opts.setOverdue(false);
      return;
    }
    const base = Math.max(pendingSince ?? opts.now(), lastInputAt ?? 0);
    const delay = base + SYNC_QUIET_MS - opts.now();
    if (delay <= 0) {
      if (!opts.overdue()) opts.setOverdue(true);
      return;
    }
    timer = opts.setTimer(() => {
      timer = null;
      if (opts.pending() > 0 && !opts.overdue()) opts.setOverdue(true);
    }, delay);
  };

  return {
    pendingChanged(previous) {
      if (opts.pending() === 0) pendingSince = null;
      else if (previous === 0 || pendingSince === null) pendingSince = opts.now();
      refresh();
    },
    input() {
      lastInputAt = opts.now();
      if (opts.overdue()) opts.setOverdue(false);
      refresh();
    },
    refresh,
    dispose: clear,
  };
}

interface WiringOptions {
  isOnline: () => boolean;
  subscribeOnline: (onChange: (online: boolean) => void) => () => void;
  isReachable: () => boolean;
  subscribeReachable: (listener: () => void) => () => void;
  getPending: () => PendingState;
  subscribePending: (listener: () => void) => () => void;
  onUpdateRequired: (listener: () => void) => () => void;
  now: () => number;
  setTimer: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer: (handle: ReturnType<typeof setTimeout>) => void;
  subscribeInput: (onInput: () => void) => () => void;
}

interface OfflineCore {
  getState: () => OfflineState;
  subscribe: (listener: () => void) => () => void;
  dispose: () => void;
}

function initialOfflineState(opts: WiringOptions): OfflineState {
  return {
    online: opts.isOnline(),
    reachable: opts.isReachable(),
    ...readPendingSnapshot(opts.getPending),
    updateRequired: false,
    overdue: false,
  };
}

/** Builds the state, its quiet-window tracker and every subscription that keeps them current. */
function createOfflineCore(opts: WiringOptions): OfflineCore {
  const listeners = new Set<() => void>();
  let state: OfflineState = initialOfflineState(opts);

  const apply = (patch: Partial<OfflineState>): void => {
    state = { ...state, ...patch };
    for (const listener of [...listeners]) listener();
  };

  const tracker = createSyncTracker({
    now: opts.now,
    setTimer: opts.setTimer,
    clearTimer: opts.clearTimer,
    pending: () => state.pending,
    online: () => state.online,
    reachable: () => state.reachable,
    overdue: () => state.overdue,
    setOverdue: (overdue) => {
      if (state.overdue !== overdue) apply({ overdue });
    },
  });

  const setPending = (snapshot: Pick<OfflineState, "pending" | "failed" | "overwrote">): void => {
    const previous = state.pending;
    apply(snapshot.pending === 0 ? { ...snapshot, overdue: false } : snapshot);
    tracker.pendingChanged(previous);
  };

  const unsubOnline = opts.subscribeOnline((online) => {
    if (online === state.online) return;
    apply({ online });
    tracker.refresh();
  });
  const unsubReachable = opts.subscribeReachable(() => {
    const reachable = opts.isReachable();
    if (reachable === state.reachable) return;
    apply({ reachable });
    tracker.refresh();
  });
  const unsubPending = opts.subscribePending(() => setPending(readPendingSnapshot(opts.getPending)));
  const unsubUpdate = opts.onUpdateRequired(() => {
    if (!state.updateRequired) apply({ updateRequired: true });
  });
  const unsubInput = opts.subscribeInput(() => tracker.input());

  tracker.refresh();

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      tracker.dispose();
      unsubOnline();
      unsubReachable();
      unsubPending();
      unsubUpdate();
      unsubInput();
      listeners.clear();
    },
  };
}

function resolveConnectivity(opts: OfflineStoreOptions): Pick<WiringOptions, "isOnline" | "subscribeOnline" | "isReachable" | "subscribeReachable"> {
  return {
    isOnline: opts.isOnline ?? defaultIsOnline,
    subscribeOnline: opts.subscribeOnline ?? defaultSubscribeOnline,
    isReachable: opts.isReachable ?? isServerReachable,
    subscribeReachable: opts.subscribeReachable ?? subscribeReachable,
  };
}

function resolveSync(
  opts: OfflineStoreOptions,
): Pick<WiringOptions, "getPending" | "subscribePending" | "onUpdateRequired" | "now" | "setTimer" | "clearTimer" | "subscribeInput"> {
  return {
    getPending: opts.getPending ?? getPending,
    subscribePending: opts.subscribePending ?? subscribePending,
    onUpdateRequired: opts.onUpdateRequired ?? onUpdateRequired,
    now: opts.now ?? (() => Date.now()),
    setTimer: opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms)),
    clearTimer: opts.clearTimer ?? ((handle) => clearTimeout(handle)),
    subscribeInput: opts.subscribeInput ?? defaultSubscribeInput,
  };
}

/**
 * Creates an external store tracking connectivity, pending sync items, failures, overwrites, and SW/protocol updates.
 * "Syncing N…" is quiet until pending edits have had no keystroke for `SYNC_QUIET_MS`; offline, unreachable and
 * failed states show at once.
 */
export function createOfflineStore(options: OfflineStoreOptions = {}): OfflineStore {
  return createOfflineCore({ ...resolveConnectivity(options), ...resolveSync(options) });
}

export const offlineStore = createOfflineStore();
