import { type CollectionId, CollectionBundle, type PropertyId, Row, type RowId, type UserId, type ViewId, type WorkspaceId, WsServerMessage } from "@tn/core/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../common/api/index.ts";
import { OFFLINE_UNSUPPORTED, OfflineError } from "../../common/offline/errors.ts";
import { undoStack } from "../../common/undo/index.ts";
import type { DatabaseApi, MoveRowInput } from "./api.ts";
import { type ServerEventMessage, createDatabaseStore, databaseSelectors } from "./store.ts";

const uid = (n: number): string => `01950000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const WS = uid(1) as WorkspaceId;
const U1 = uid(2) as UserId;
const U2 = uid(3) as UserId;
const TEAM = uid(4);
const C = uid(10) as CollectionId;
const TITLE = uid(20) as PropertyId;
const TAG = uid(21) as PropertyId;
const OA = uid(30);
const OB = uid(31);
const V = uid(40) as ViewId;
const R1 = uid(50) as RowId;
const R2 = uid(51) as RowId;
const R3 = uid(52) as RowId;
const AT = "2026-12-09T10:00:00.000Z";
const LATER = "2026-12-09T11:00:00.000Z";

const BUNDLE = CollectionBundle.parse({
  collection: { id: C, workspaceId: WS, teamId: TEAM, title: "Tasks", description: "d", isInline: false, parentPageId: null, version: 1, createdAt: AT, updatedAt: AT },
  properties: [
    { collectionId: C, def: { v: 1, id: TITLE, name: "Name", type: "title", config: {} }, position: "a0", version: 1 },
    { collectionId: C, def: { v: 1, id: TAG, name: "Tag", type: "select", config: { options: [{ id: OA, name: "A", color: "blue" }, { id: OB, name: "B", color: "red" }] } }, position: "a1", version: 1 },
  ],
  views: [{ collectionId: C, hostPageId: null, config: { v: 1, id: V, name: "Board", type: "board", visible: [TITLE], widths: {}, sorts: [], quickFilters: [] }, position: "a0", version: 1 }],
});

const rowOf = (id: RowId, position: string, { version = 3, tag = OA } = {}): Row =>
  Row.parse({ id, collectionId: C, title: id, props: { [TAG]: tag }, position, version, createdAt: AT, createdBy: U1, updatedAt: AT, updatedBy: U1 });

function makeApi() {
  return {
    fetchBundle: vi.fn(async () => BUNDLE),
    fetchAllRows: vi.fn(async () => ({ rows: [rowOf(R1, "a0"), rowOf(R2, "a1"), rowOf(R3, "a2")], truncated: false })),
    fetchRows: vi.fn(async () => [rowOf(R1, "a0"), rowOf(R2, "a1"), rowOf(R3, "a2")]),
    moveRow: vi.fn(async (_w: unknown, id: RowId, input: MoveRowInput) => ({ row: rowOf(id, "a1V", { version: 4, tag: (input.props?.[TAG] as string | undefined) ?? OA }), version: 4, overwrote: [] as PropertyId[] })),
    patchRow: vi.fn(async () => ({ status: "queued" as const, clientMutationId: "q" })),
    patchCollection: vi.fn(async () => ({ ...BUNDLE.collection, version: 2, descriptionHidden: true })),
  };
}

async function loaded() {
  const api = makeApi();
  let n = 0;
  const store = createDatabaseStore({ api: api as unknown as DatabaseApi, accountIndex: () => 0, newId: () => `id-${++n}` });
  store.actions.bind({ userId: U1, workspaceId: WS });
  await store.actions.loadCollection(C);
  const order = (): RowId[] => store.getState().rowIdsByCollection[C] ?? [];
  const row = (id: RowId): Row | undefined => store.getState().rows[id];
  return { store, api, order, row, state: () => store.getState() };
}

function event(name: string, fields: object, extra: object = {}): ServerEventMessage {
  const base = { type: "event", seq: 1, prev: 0, at: LATER, workspaceId: WS, teamId: TEAM, actor: { kind: "user", id: U2 }, event: name };
  return WsServerMessage.parse({ ...base, ...fields, ...extra }) as ServerEventMessage;
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const move = { afterRowId: R2, beforeRowId: R3 };

beforeEach(() => undoStack.clear());

describe("database store: moveRow", () => {
  it("applies the new order and value at once, then adopts the server position", async () => {
    const { store, api, order, row, state } = await loaded();
    store.actions.moveRow(R1, { ...move, props: { [TAG]: OB } });
    expect(order()).toEqual([R2, R1, R3]);
    expect(row(R1)?.props[TAG]).toBe(OB);
    expect(api.moveRow).toHaveBeenCalledWith(expect.anything(), R1, { props: { [TAG]: OB }, move });
    await flush();
    expect(row(R1)).toMatchObject({ position: "a1V", version: 4 });
    expect(state().pending).toEqual({});
  });

  it("a drop into the row's own gap sends nothing", async () => {
    const { store, api } = await loaded();
    store.actions.moveRow(R2, { afterRowId: R1, beforeRowId: R3, props: { [TAG]: OA } });
    expect(api.moveRow).not.toHaveBeenCalled();
  });

  it("own echo adopts the position and version", async () => {
    const { store, api, row, state } = await loaded();
    api.moveRow.mockReturnValueOnce(new Promise(() => undefined));
    store.actions.moveRow(R1, move);
    store.actions.applyEvent(event("row.moved", { collectionId: C, rowId: R1, version: 4, position: "a1X" }, { clientMutationId: "id-1" }));
    expect(row(R1)).toMatchObject({ position: "a1X", version: 4, updatedAt: AT });
    expect(state().pending).toEqual({});
  });

  it("a newer remote move arriving while pending is read back after the response", async () => {
    const { store, api, order, row, state } = await loaded();
    let respond: () => void = () => undefined;
    const res = { row: rowOf(R1, "a1V", { version: 4, tag: OB }), version: 4, overwrote: [] as PropertyId[] };
    api.moveRow.mockReturnValueOnce(new Promise((ok) => (respond = () => ok(res))));
    api.fetchRows.mockResolvedValueOnce([rowOf(R1, "a3", { version: 5 })]);
    store.actions.moveRow(R1, { ...move, props: { [TAG]: OB } });
    store.actions.applyEvent(event("row.updated", { collectionId: C, rowId: R1, version: 5, changedIds: [TAG], changed: { [TAG]: OA }, position: "a3" }));
    respond();
    await flush();
    expect(api.fetchRows).toHaveBeenCalledWith(expect.anything(), C, [R1]);
    expect(order()).toEqual([R2, R3, R1]);
    expect(row(R1)).toMatchObject({ position: "a3", version: 5, props: { [TAG]: OA } });
    expect(state().pending).toEqual({});
  });

  it("a failure rolls back order and value and drops the undo entry", async () => {
    const { store, api, order, row, state } = await loaded();
    api.moveRow.mockRejectedValueOnce(new ApiError("FORBIDDEN", "no", { status: 403 }));
    store.actions.moveRow(R1, { ...move, props: { [TAG]: OB } });
    await flush();
    expect(order()).toEqual([R1, R2, R3]);
    expect(row(R1)?.props[TAG]).toBe(OA);
    expect(databaseSelectors.notices(state())[0]).toMatchObject({ code: "FORBIDDEN" });
    expect(undoStack.undoLast()).toBeNull();
  });

  it("undo moves back to the old neighbours and value, retrying the other neighbour when the anchor is gone", async () => {
    const { store, api, row } = await loaded();
    const undone = vi.fn();
    store.actions.moveRow(R2, { afterRowId: R3, beforeRowId: null, props: { [TAG]: OB } }, { alsoUndo: undone });
    await flush();
    api.moveRow.mockRejectedValueOnce(new ApiError("VALIDATION_FAILED", "gone", { status: 400, details: { reason: "BAD_ANCHOR" } }));
    await undoStack.undoLast();
    expect(undone).toHaveBeenCalled();
    expect(api.moveRow.mock.calls.slice(1).map((c) => c[2])).toEqual([
      { props: { [TAG]: OA }, move: { afterRowId: R1, beforeRowId: R3 } },
      { props: { [TAG]: OA }, move: { afterRowId: null, beforeRowId: R3 } },
    ]);
    expect(row(R2)?.props[TAG]).toBe(OA);
  });

  it("a failure arriving after the store was rebound changes nothing", async () => {
    const { store, api, state } = await loaded();
    let reject: (e: unknown) => void = () => undefined;
    api.moveRow.mockReturnValueOnce(new Promise((_, no) => (reject = no)));
    store.actions.moveRow(R1, move);
    store.actions.bind(null);
    reject(new ApiError("FORBIDDEN", "no", { status: 403 }));
    await flush();
    expect(state()).toMatchObject({ rows: {}, pending: {}, notices: [] });
  });

  it("offline: a value change falls back to the queued patch, a pure reorder reverts with a notice", async () => {
    const { store, api, order, row, state } = await loaded();
    api.moveRow.mockRejectedValue(new OfflineError(OFFLINE_UNSUPPORTED));
    store.actions.moveRow(R1, move);
    await flush();
    expect(order()).toEqual([R1, R2, R3]);
    expect(databaseSelectors.notices(state())[0]).toMatchObject({ code: OFFLINE_UNSUPPORTED });
    store.actions.moveRow(R1, { ...move, props: { [TAG]: OB } });
    await flush();
    expect(api.patchRow).toHaveBeenCalledWith(expect.anything(), R1, { props: { [TAG]: OB }, ifMatch: 3 });
    expect(row(R1)?.props[TAG]).toBe(OB);
    expect(order()).toEqual([R1, R2, R3]);
  });
});

describe("database store: remote row events", () => {
  it("row.moved reorders without touching last edited; row.updated stamps it", async () => {
    const { store, order, row } = await loaded();
    store.actions.applyEvent(event("row.moved", { collectionId: C, rowId: R3, version: 4, position: "Zz" }));
    expect(order()).toEqual([R3, R1, R2]);
    expect(row(R3)?.updatedAt).toBe(AT);
    store.actions.applyEvent(event("row.updated", { collectionId: C, rowId: R3, version: 5, changedIds: [TAG], changed: { [TAG]: OB }, position: "a3" }));
    expect(order()).toEqual([R1, R2, R3]);
    expect(row(R3)).toMatchObject({ updatedAt: LATER, updatedBy: U2, lastEditedAt: LATER, lastEditedBy: U2 });
  });
});

describe("database store: descriptionHidden", () => {
  it("applies at once, applies a remote event, and rolls back on failure", async () => {
    const { store, api, state } = await loaded();
    store.actions.setDescriptionHidden(C, true);
    expect(state().collections[C]?.descriptionHidden).toBe(true);
    expect(api.patchCollection).toHaveBeenCalledWith(expect.anything(), C, { descriptionHidden: true });
    await flush();
    store.actions.applyEvent(event("collection.updated", { collectionId: C, version: 3, descriptionHidden: false }));
    expect(state().collections[C]).toMatchObject({ descriptionHidden: false, description: "d", version: 3 });
    api.patchCollection.mockRejectedValueOnce(new ApiError("FORBIDDEN", "no", { status: 403 }));
    store.actions.setDescriptionHidden(C, true);
    await flush();
    expect(state().collections[C]?.descriptionHidden).toBe(false);
  });
});
