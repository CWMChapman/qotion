import { CollectionBundle, type CollectionId, type PropertyId, type UserId, View, type ViewId, type WorkspaceId, WsServerMessage } from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../../common/api/index.ts";
import type { DatabaseApi } from "./api.ts";
import { type ServerEventMessage, createDatabaseStore, databaseSelectors } from "./store.ts";
import { afterViewIdForIndex } from "./viewMove.ts";

const uid = (n: number): string => `01950000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const WS = uid(1) as WorkspaceId;
const U1 = uid(2) as UserId;
const U2 = uid(3) as UserId;
const TEAM = uid(4);
const C = uid(10) as CollectionId;
const TITLE = uid(20) as PropertyId;
const [V1, V2, V3] = [30, 31, 32].map((n) => uid(n) as ViewId) as [ViewId, ViewId, ViewId];
const AT = "2026-12-09T10:00:00.000Z";

const viewOf = (id: ViewId, name: string, at: { position: string; version?: number }) =>
  View.parse({
    collectionId: C,
    hostPageId: null,
    config: { v: 1, id, name, type: "table", visible: [TITLE], widths: {}, sorts: [], quickFilters: [] },
    position: at.position,
    version: at.version ?? 1,
  });

const BUNDLE = CollectionBundle.parse({
  collection: { id: C, workspaceId: WS, teamId: TEAM, title: "Items", description: "d", isInline: false, parentPageId: null, version: 1, createdAt: AT, updatedAt: AT },
  properties: [{ collectionId: C, def: { v: 1, id: TITLE, name: "Name", type: "title", config: {} }, position: "a0", version: 1 }],
  views: [viewOf(V1, "Alpha", { position: "a0" }), viewOf(V2, "Beta", { position: "a1" }), viewOf(V3, "Gamma", { position: "a2" })],
});

const flushMicrotasks = async () => {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
};

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function loaded() {
  let seq = 0;
  const api = {
    fetchBundle: vi.fn(async () => BUNDLE),
    fetchAllRows: vi.fn(async () => ({ rows: [], truncated: false })),
    moveView: vi.fn(async (_w: unknown, id: ViewId) => ({ view: viewOf(id, "Moved", { position: "a0V", version: 2 }) })),
    putView: vi.fn(async (_w: unknown, id: ViewId, body: { config: View["config"] }) => ({
      view: View.parse({ ...viewOf(id, "Updated", { position: "a0", version: 2 }), config: body.config }),
    })),
  };
  const store = createDatabaseStore({ api: api as unknown as DatabaseApi, accountIndex: () => 0, newId: () => `cmid-${++seq}` });
  store.actions.bind({ userId: U1, workspaceId: WS });
  await store.actions.loadCollection(C);
  const names = () => databaseSelectors.siblings(store.getState(), V1).map((v) => v.config.name);
  const known = (id: ViewId) => store.getState().views[id];
  return { store, api, names, known };
}

function viewUpdated(id: ViewId, opts: { position: string; version: number; name?: string; clientMutationId?: string }): ServerEventMessage {
  const base = {
    type: "event",
    seq: 1,
    prev: 0,
    at: AT,
    workspaceId: WS,
    teamId: TEAM,
    actor: { kind: "user", id: opts.clientMutationId ? U1 : U2 },
    event: "view.updated",
    ...(opts.clientMutationId === undefined ? {} : { clientMutationId: opts.clientMutationId }),
  };
  const view = viewOf(id, opts.name ?? "Remote", { position: opts.position, version: opts.version });
  return WsServerMessage.parse({ ...base, collectionId: C, viewId: id, hostPageId: null, version: opts.version, view }) as ServerEventMessage;
}

describe("afterViewIdForIndex", () => {
  const list = BUNDLE.views;
  it("returns undefined for no-ops and out-of-bounds indices, and null when moving to index 0", () => {
    expect(afterViewIdForIndex(list, 1, 1)).toBeUndefined();
    expect(afterViewIdForIndex(list, -1, 0)).toBeUndefined();
    expect(afterViewIdForIndex(list, 0, 3)).toBeUndefined();
    expect(afterViewIdForIndex(list, 2, 0)).toBeNull();
    expect(afterViewIdForIndex(list, 0, 2)).toBe(V3);
    expect(afterViewIdForIndex(list, 2, 1)).toBe(V1);
  });
});

describe("database store: moveView", () => {
  it("records pending, updates position optimistically, and merges server position/version without clobbering concurrent config edits", async () => {
    const { store, api, names, known } = await loaded();
    const d = deferred<{ view: View }>();
    api.moveView.mockReturnValueOnce(d.promise);

    const done = store.actions.moveView(V3, null);
    expect(names()).toEqual(["Gamma", "Alpha", "Beta"]);
    expect(Object.values(store.getState().pending)).toEqual([{ kind: "database.moveView", before: { t: "viewMove", viewId: V3, restore: "a2" } }]);

    // Concurrent local rename while moveView is in flight.
    store.actions.updateView(V3, (cfg) => ({ ...cfg, name: "Gamma Edited" }));
    expect(known(V3)?.config.name).toBe("Gamma Edited");

    d.resolve({ view: viewOf(V3, "Gamma", { position: "Z", version: 2 }) });
    await done;

    expect(Object.keys(store.getState().pending)).toHaveLength(0);
    expect(known(V3)).toMatchObject({ position: "Z", version: 2 });
    expect(known(V3)?.config.name).toBe("Gamma Edited");
  });

  it("ignores stale HTTP response after own echo and a newer remote move", async () => {
    const { store, api, known } = await loaded();
    const first = deferred<{ view: View }>();
    api.moveView.mockReturnValueOnce(first.promise);

    const p1 = store.actions.moveView(V3, null);
    const [cmid1] = Object.keys(store.getState().pending);

    // Own echo arrives, then a newer remote move at version 3 before HTTP resolves.
    store.actions.applyEvent(viewUpdated(V3, { position: "Zy", version: 2, name: "Gamma", clientMutationId: cmid1 }));
    store.actions.applyEvent(viewUpdated(V3, { position: "Zx", version: 3, name: "Gamma" }));
    first.resolve({ view: viewOf(V3, "Gamma", { position: "Zy", version: 2 }) });
    await p1;
    expect(known(V3)).toMatchObject({ position: "Zx", version: 3 });
  });

  it("keeps newer optimistic position when an older move resolves first while a newer move is pending", async () => {
    const { store, api, known } = await loaded();
    const first = deferred<{ view: View }>();
    const second = deferred<{ view: View }>();
    api.moveView.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    const p1 = store.actions.moveView(V3, null);
    const p2 = store.actions.moveView(V3, V1);

    first.resolve({ view: viewOf(V3, "Gamma", { position: "Zy", version: 2 }) });
    await p1;
    expect(known(V3)?.position).toBe("a0V");

    second.resolve({ view: viewOf(V3, "Gamma", { position: "a0x", version: 3 }) });
    await p2;
    expect(known(V3)).toMatchObject({ position: "a0x", version: 3 });
  });

  it("both moves of one view fail: the view goes back to where it was", async () => {
    const { store, api, names, known } = await loaded();
    const first = deferred<{ view: View }>();
    const second = deferred<{ view: View }>();
    api.moveView.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    const p1 = store.actions.moveView(V3, null);
    const p2 = store.actions.moveView(V3, V1);

    first.reject(new ApiError("FORBIDDEN", "no", { status: 403 }));
    await p1;
    second.reject(new ApiError("FORBIDDEN", "no", { status: 403 }));
    await p2;

    expect(known(V3)?.position).toBe("a2");
    expect(names()).toEqual(["Alpha", "Beta", "Gamma"]);
    expect(Object.keys(store.getState().pending)).toHaveLength(0);
  });

  it("first move succeeds, second fails: the view keeps the server's key from the first", async () => {
    const { store, api, names, known } = await loaded();
    const first = deferred<{ view: View }>();
    const second = deferred<{ view: View }>();
    api.moveView.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    const p1 = store.actions.moveView(V3, null);
    const p2 = store.actions.moveView(V3, V1);

    first.resolve({ view: viewOf(V3, "Gamma", { position: "Zy", version: 2 }) });
    await p1;
    second.reject(new ApiError("FORBIDDEN", "no", { status: 403 }));
    await p2;

    expect(known(V3)?.position).toBe("Zy");
    expect(names()).toEqual(["Gamma", "Alpha", "Beta"]);
  });

  it("own echo of the first move, then the second fails: the view keeps the echoed server key", async () => {
    const { store, api, names, known } = await loaded();
    const first = deferred<{ view: View }>();
    const second = deferred<{ view: View }>();
    api.moveView.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    const p1 = store.actions.moveView(V3, null);
    const [cmidA] = Object.keys(store.getState().pending);
    if (cmidA === undefined) throw new Error("no pending");
    const p2 = store.actions.moveView(V3, V1);

    store.actions.applyEvent(viewUpdated(V3, { position: "Zy", version: 2, name: "Gamma", clientMutationId: cmidA }));
    // B's optimistic key is still shown: no snap-back from the echo.
    expect(known(V3)?.position).toBe("a0V");

    first.resolve({ view: viewOf(V3, "Gamma", { position: "Zy", version: 2 }) });
    await p1;
    second.reject(new ApiError("FORBIDDEN", "no", { status: 403 }));
    await p2;
    expect(known(V3)?.position).toBe("Zy");
    expect(names()).toEqual(["Gamma", "Alpha", "Beta"]);
    expect(Object.keys(store.getState().pending)).toHaveLength(0);
  });

  it("rolls back position and adds error notice on failure", async () => {
    const { store, api, names, known } = await loaded();
    api.moveView.mockRejectedValueOnce(new ApiError("FORBIDDEN", "no", { status: 403 }));

    await store.actions.moveView(V3, null);
    expect(names()).toEqual(["Alpha", "Beta", "Gamma"]);
    expect(known(V3)?.position).toBe("a2");
    expect(Object.keys(store.getState().pending)).toHaveLength(0);
    expect(databaseSelectors.notices(store.getState())[0]).toMatchObject({ kind: "error", code: "FORBIDDEN" });
  });

  it("adopts e.view.position on moveView own echo while preserving local config", async () => {
    const { store, api, known } = await loaded();
    const d = deferred<{ view: View }>();
    api.moveView.mockReturnValueOnce(d.promise);

    void store.actions.moveView(V3, null);
    const cmid = Object.keys(store.getState().pending)[0];
    store.actions.updateView(V3, (cfg) => ({ ...cfg, name: "Local Rename" }));

    store.actions.applyEvent(viewUpdated(V3, { position: "Y", version: 2, name: "Server Name", clientMutationId: cmid }));
    expect(known(V3)).toMatchObject({ position: "Y", version: 2 });
    expect(known(V3)?.config.name).toBe("Local Rename");
  });

  it("does not let putView echo or remote view.updated overwrite an in-flight moveView position", async () => {
    const { store, api, known } = await loaded();
    const putD = deferred<{ view: View }>();
    const moveD = deferred<{ view: View }>();
    api.putView.mockReturnValueOnce(putD.promise);
    api.moveView.mockReturnValueOnce(moveD.promise);

    // Trigger a putView (flush via vi.useFakeTimers or wait 300ms? Let's use fake timers or just trigger moveView first then putView).
    vi.useFakeTimers();
    try {
      store.actions.updateView(V3, (cfg) => ({ ...cfg, name: "Renamed" }));
      vi.advanceTimersByTime(350);
      const putCmid = Object.keys(store.getState().pending)[0];

      void store.actions.moveView(V3, null);
      const optimisticPos = known(V3)?.position;
      expect(optimisticPos).toBeDefined();
      expect(optimisticPos).not.toBe("a2");

      // putView echo arrives while moveView is still pending: must keep optimisticPos.
      store.actions.applyEvent(viewUpdated(V3, { position: "a2", version: 2, name: "Renamed", clientMutationId: putCmid }));
      expect(known(V3)?.position).toBe(optimisticPos);

      // Remote view.updated arrives while moveView is still pending: must keep optimisticPos.
      store.actions.applyEvent(viewUpdated(V3, { position: "a2", version: 3, name: "Remote Rename" }));
      expect(known(V3)?.position).toBe(optimisticPos);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reorders databaseSelectors.siblings on remote view.updated", async () => {
    const { store, names } = await loaded();
    store.actions.applyEvent(viewUpdated(V1, { position: "a3", version: 2, name: "Alpha" }));
    expect(names()).toEqual(["Beta", "Gamma", "Alpha"]);
  });

  it("hands down remote view.updated position as restore point when a move is pending and later fails (Finding 1)", async () => {
    const { store, api, known } = await loaded();
    const moveD = deferred<{ view: View }>();
    api.moveView.mockReturnValueOnce(moveD.promise);

    const p = store.actions.moveView(V3, null);
    const optimisticPos = known(V3)?.position;
    expect(optimisticPos).not.toBe("a2");

    // Remote move arrives while ours is in flight: keeps optimisticPos, bumps version, and updates restore point to "a0V".
    store.actions.applyEvent(viewUpdated(V3, { position: "a0V", version: 2, name: "Gamma" }));
    expect(known(V3)).toMatchObject({ position: optimisticPos, version: 2 });

    // Our move fails: must roll back to the remote position "a0V", not the pre-move "a2".
    moveD.reject(new ApiError("FORBIDDEN", "no", { status: 403 }));
    await p;
    expect(known(V3)).toMatchObject({ position: "a0V", version: 2 });
  });

  it("flushes debounced updateView before moveView, does not clobber position on putView rollback, and adopts position even if cur.version > view.version (Finding 2)", async () => {
    const { store, api, known } = await loaded();
    const putD = deferred<{ view: View }>();
    const moveD = deferred<{ view: View }>();
    api.putView.mockReturnValueOnce(putD.promise);
    api.moveView.mockReturnValueOnce(moveD.promise);

    vi.useFakeTimers();
    try {
      store.actions.updateView(V3, (cfg) => ({ ...cfg, name: "Renamed" }));
      // Immediately move within the 300ms debounce window: moveView must flush putView before calling api.moveView.
      const moveP = store.actions.moveView(V3, null);
      const optimisticPos = known(V3)?.position;
      expect(optimisticPos).not.toBe("a2");

      // Wait microtasks for flush() to invoke putView.
      await flushMicrotasks();
      expect(api.putView).toHaveBeenCalledTimes(1);
      expect(api.moveView).not.toHaveBeenCalled();

      // Suppose putView fails: rollbackView must restore config.name without clobbering optimisticPos.
      putD.reject(new ApiError("INTERNAL", "boom", { status: 500 }));
      await flushMicrotasks();
      expect(known(V3)?.config.name).toBe("Gamma");
      expect(known(V3)?.position).toBe(optimisticPos);

      // Now api.moveView is dispatched; while in flight, a remote edit bumps cur.version to 3.
      expect(api.moveView).toHaveBeenCalledTimes(1);
      store.actions.applyEvent(viewUpdated(V3, { position: "a2", version: 3, name: "Remote Config" }));
      expect(known(V3)?.position).toBe(optimisticPos);

      // moveView resolves with version 2 (< cur.version 3): must still adopt server position "Zy" and keep version 3.
      moveD.resolve({ view: viewOf(V3, "Gamma", { position: "Zy", version: 2 }) });
      await moveP;
      expect(known(V3)).toMatchObject({ position: "Zy", version: 3 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("identifies repeated moves of one view by id instead of position string and serializes POSTs (Finding 3)", async () => {
    const { store, api, known } = await loaded();
    const d1 = deferred<{ view: View }>();
    const d2 = deferred<{ view: View }>();
    const d3 = deferred<{ view: View }>();
    api.moveView.mockReturnValueOnce(d1.promise).mockReturnValueOnce(d2.promise).mockReturnValueOnce(d3.promise);

    // Move 1 (null -> "Zz"), Move 2 (V1 -> "a0V"), Move 3 (null -> "Zz", same optimistic key as Move 1).
    const p1 = store.actions.moveView(V3, null);
    const p2 = store.actions.moveView(V3, V1);
    const p3 = store.actions.moveView(V3, null);
    expect(known(V3)?.position).toBe("Zz");
    await flushMicrotasks();
    expect(api.moveView).toHaveBeenCalledTimes(1);

    // Move 1 fails while Move 3 is pending: must NOT clobber Move 3's "Zz" back to "a2".
    d1.reject(new ApiError("FORBIDDEN", "no", { status: 403 }));
    await p1;
    await flushMicrotasks();
    expect(known(V3)?.position).toBe("Zz");
    expect(api.moveView).toHaveBeenCalledTimes(2);

    // Move 2 succeeds with server key "a0W": Move 3 stays at "Zz", restore becomes "a0W".
    d2.resolve({ view: viewOf(V3, "Gamma", { position: "a0W", version: 2 }) });
    await p2;
    await flushMicrotasks();
    expect(known(V3)?.position).toBe("Zz");
    expect(api.moveView).toHaveBeenCalledTimes(3);

    // Move 3 fails: rolls back to Move 2's server key "a0W".
    d3.reject(new ApiError("FORBIDDEN", "no", { status: 403 }));
    await p3;
    expect(known(V3)?.position).toBe("a0W");
    expect(Object.keys(store.getState().pending)).toHaveLength(0);
  });
});
