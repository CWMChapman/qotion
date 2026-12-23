import { UserId, WorkspaceId } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import type { FailedItem } from "../../common/offline/db.ts";
import type { PendingState } from "../../common/offline/pending.ts";
import { createOfflineStore, failedInScope, indicatorLabel, SYNC_QUIET_MS } from "./store.ts";

const WS = WorkspaceId.parse("01950000-0000-7000-8000-000000000010");

function makeHarness(initialOnline = true) {
  let online = initialOnline;
  let pending: PendingState = { outbox: 0, docs: 0, failed: [], overwrote: 0 };
  const onlineListeners = new Set<(next: boolean) => void>();
  const pendingListeners = new Set<() => void>();
  const updateListeners = new Set<() => void>();
  let inputListener: (() => void) | null = null;
  let clock = 1_000;
  let timer: { run: () => void; at: number } | null = null;

  const store = createOfflineStore({
    isOnline: () => online,
    subscribeOnline: (fn) => {
      onlineListeners.add(fn);
      return () => {
        onlineListeners.delete(fn);
      };
    },
    getPending: () => pending,
    subscribePending: (fn) => {
      pendingListeners.add(fn);
      return () => {
        pendingListeners.delete(fn);
      };
    },
    onUpdateRequired: (fn) => {
      updateListeners.add(fn);
      return () => {
        updateListeners.delete(fn);
      };
    },
    now: () => clock,
    setTimer: (run, ms) => {
      timer = { run, at: clock + ms };
      return 1 as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimer: () => {
      timer = null;
    },
    subscribeInput: (fn) => {
      inputListener = fn;
      return () => {
        inputListener = null;
      };
    },
  });

  return {
    store,
    setOnline(next: boolean) {
      online = next;
      for (const fn of onlineListeners) fn(next);
    },
    setPending(next: Partial<PendingState>) {
      pending = { ...pending, ...next };
      for (const fn of pendingListeners) fn();
    },
    triggerUpdate() {
      for (const fn of updateListeners) fn();
    },
    /** Moves the clock forward, running the quiet-period timer when its deadline passes. */
    advance(ms: number) {
      clock += ms;
      if (timer !== null && clock >= timer.at) {
        const fired = timer;
        timer = null;
        fired.run();
      }
    },
    type() {
      inputListener?.();
    },
    timerArmed: () => timer !== null,
    listenerCount: () => onlineListeners.size + pendingListeners.size + updateListeners.size,
  };
}

describe("indicatorLabel", () => {
  it.each([
    { online: true, pending: 0, expected: null },
    { online: false, pending: 0, expected: "Offline" },
    { online: false, pending: 2, expected: "Offline · 2 pending" },
    { online: true, pending: 1, expected: null },
    { online: true, pending: 1, overdue: true, expected: "Syncing 1…" },
    { online: true, pending: 4, overdue: true, expected: "Syncing 4…" },
  ])("returns $expected when online=$online, pending=$pending, overdue=$overdue", ({ online, pending, overdue, expected }) => {
    expect(indicatorLabel({ online, pending, ...(overdue === undefined ? {} : { overdue }) })).toBe(expected);
  });

  it.each([
    { online: true, pending: 0, expected: "Can't reach the server · Reconnecting…" },
    { online: true, pending: 2, expected: "Can't reach the server · Reconnecting… · 2 pending" },
    { online: false, pending: 0, expected: "Offline" },
  ])("with the server unreachable returns $expected when online=$online", ({ online, pending, expected }) => {
    expect(indicatorLabel({ online, pending, reachable: false })).toBe(expected);
  });
});

describe("createOfflineStore", () => {
  it("follows the server becoming unreachable", () => {
    let reachable = true;
    let notify = (): void => {};
    const store = createOfflineStore({
      isReachable: () => reachable,
      subscribeReachable: (fn) => {
        notify = fn;
        return () => {};
      },
    });
    reachable = false;
    notify();
    expect(store.getState().reachable).toBe(false);
    store.dispose();
  });

  it("tracks online/offline transitions, pending counts and the quiet window", () => {
    const h = makeHarness(true);
    expect(indicatorLabel(h.store.getState())).toBeNull();

    h.setOnline(false);
    h.setPending({ outbox: 1, docs: 1 });
    expect(h.store.getState().online).toBe(false);
    expect(h.store.getState().pending).toBe(2);
    expect(indicatorLabel(h.store.getState())).toBe("Offline · 2 pending");
    expect(h.timerArmed()).toBe(false);

    h.setOnline(true);
    h.setPending({ outbox: 1, docs: 0 });
    expect(h.store.getState().online).toBe(true);
    expect(h.store.getState().pending).toBe(1);
    // Online with pending edits: hidden until the quiet window passes.
    expect(indicatorLabel(h.store.getState())).toBeNull();
    expect(h.store.getState().overdue).toBe(false);

    h.advance(SYNC_QUIET_MS);
    expect(h.store.getState().overdue).toBe(true);
    expect(indicatorLabel(h.store.getState())).toBe("Syncing 1…");

    h.setPending({ outbox: 0, docs: 0 });
    expect(h.store.getState().overdue).toBe(false);
    expect(indicatorLabel(h.store.getState())).toBeNull();
    h.store.dispose();
  });

  it("keeps the pill hidden while typing and shows it 15 s after the last key", () => {
    const h = makeHarness(true);
    h.setPending({ outbox: 1, docs: 0 });
    h.advance(10_000);
    expect(h.store.getState().overdue).toBe(false);

    h.type();
    h.advance(10_000);
    // 20 s of pending edits, but the last keystroke was 10 s ago.
    expect(h.store.getState().overdue).toBe(false);
    expect(indicatorLabel(h.store.getState())).toBeNull();

    h.advance(5_000);
    expect(h.store.getState().overdue).toBe(true);
    expect(indicatorLabel(h.store.getState())).toBe("Syncing 1…");
    h.store.dispose();
  });

  it("shows offline pending immediately, with no quiet timer", () => {
    const h = makeHarness(false);
    h.setPending({ outbox: 2, docs: 0 });
    expect(indicatorLabel(h.store.getState())).toBe("Offline · 2 pending");
    expect(h.timerArmed()).toBe(false);
    h.store.dispose();
  });

  it("tracks failed items, overwrote count, and updateRequired", () => {
    const h = makeHarness(true);
    const failedItem: FailedItem = {
      v: 1,
      workspaceId: WS,
      kind: "database.patchRow",
      path: `/api/v1/workspaces/${WS}/rows/r1`,
      code: "NOT_FOUND",
      at: "2026-12-09T12:00:00.000Z",
    };

    h.setPending({ failed: [failedItem], overwrote: 1 });
    expect(h.store.getState().failed).toEqual([failedItem]);
    expect(h.store.getState().overwrote).toBe(1);
    expect(h.store.getState().updateRequired).toBe(false);

    h.triggerUpdate();
    expect(h.store.getState().updateRequired).toBe(true);

    h.store.dispose();
    expect(h.listenerCount()).toBe(0);
  });
});

describe("failed items", () => {
  const me = UserId.parse("01950000-0000-7000-8000-00000000000a");
  const other = UserId.parse("01950000-0000-7000-8000-00000000000b");
  const otherWs = WorkspaceId.parse("01950000-0000-7000-8000-000000000011");
  const item: FailedItem = {
    v: 1,
    userId: me,
    workspaceId: WS,
    kind: "database.patchRow",
    path: "/rows/r1",
    code: "NOT_FOUND",
    at: "2026-12-09T12:00:00.000Z",
  };

  it("shows only the current account and workspace", () => {
    const all = [item, { ...item, userId: other }, { ...item, workspaceId: otherWs }];
    expect(failedInScope(all, { userId: me, workspaceId: WS })).toEqual([item]);
  });

  it.each([
    { name: "workspace", scope: { userId: me, workspaceId: null } },
    { name: "user", scope: { userId: null, workspaceId: WS } },
  ])("shows nothing while the $name is unknown", ({ scope }) => {
    expect(failedInScope([item, { ...item, userId: undefined }], scope)).toEqual([]);
  });

  it("keeps a legacy item without a userId, for its own workspace only", () => {
    const legacy: FailedItem = { ...item, userId: undefined };
    expect(failedInScope([legacy, { ...legacy, workspaceId: otherWs }], { userId: me, workspaceId: WS })).toEqual([legacy]);
  });
});
