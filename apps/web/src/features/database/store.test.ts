import {
  type CollectionId,
  CollectionBundle,
  type OptionId,
  type PropertyId,
  Row,
  type RowId,
  type UserId,
  type ViewId,
  type WorkspaceId,
  WsServerMessage,
} from "@tn/core/contracts";
import { type QueryContext } from "@tn/core/domain";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../common/api/index.ts";
import type { DatabaseApi } from "./api.ts";
import { type DatabaseActions, type ServerEventMessage, createDatabaseStore, databaseSelectors } from "./store.ts";

const uid = (n: number): string => `01950000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const WS = uid(1) as WorkspaceId;
const U1 = uid(2) as UserId;
const U2 = uid(3) as UserId;
const TEAM = uid(4);
const C = uid(10) as CollectionId;
const C2 = uid(11) as CollectionId;
const TITLE = uid(20) as PropertyId;
const TAG = uid(21) as PropertyId;
const OA = uid(30);
const OB = uid(31);
const V = uid(40) as ViewId;
const R1 = uid(50) as RowId;
const R2 = uid(51) as RowId;
const R3 = uid(52) as RowId;
const AT = "2026-12-09T10:00:00.000Z";
const CTX: QueryContext = { now: new Date(AT), zone: "UTC", weekStart: 0 };

const text = (s: string) => [{ text: s }];

function bundleOf(id: CollectionId, viewId: string = V): CollectionBundle {
  return CollectionBundle.parse({
    collection: { id, workspaceId: WS, teamId: TEAM, title: "Tasks", description: "", isInline: false, parentPageId: null, version: 1, createdAt: AT, updatedAt: AT },
    properties: [
      { collectionId: id, def: { v: 1, id: TITLE, name: "Name", type: "title", config: {} }, position: "a0", version: 1 },
      { collectionId: id, def: { v: 1, id: TAG, name: "Tag", type: "select", config: { options: [{ id: OA, name: "A", color: "blue" }, { id: OB, name: "B", color: "red" }] } }, position: "a1", version: 1 },
    ],
    views: [{ collectionId: id, hostPageId: null, config: { v: 1, id: viewId, name: "Table", type: "table", visible: [TITLE, TAG], widths: {}, sorts: [], quickFilters: [] }, position: "a0", version: 1 }],
  });
}

function rowOf(id: RowId, title: string, opts: { tag?: string | null; version?: number; position?: string; noTitleProp?: boolean } = {}): Row {
  const { tag = null, version = 3, position = "a0", noTitleProp = false } = opts;
  const withTitleProp = !noTitleProp;
  const props: Record<string, unknown> = { ...(withTitleProp ? { [TITLE]: text(title) } : {}), ...(tag === null ? {} : { [TAG]: tag }) };
  return Row.parse({ id, collectionId: C, title, props, position, version, createdAt: AT, createdBy: U1, updatedAt: AT, updatedBy: U1 });
}

const ROWS = [rowOf(R1, "Alpha", { tag: OA, position: "a0" }), rowOf(R2, "Beta", { tag: OB, position: "a1" }), rowOf(R3, "Gamma", { position: "a2", noTitleProp: true })];

function makeApi() {
  return {
    fetchBundle: vi.fn(async (_s: unknown, id: CollectionId) => bundleOf(id)),
    fetchAllRows: vi.fn(async () => ({ rows: ROWS, truncated: false })),
    fetchRows: vi.fn(async () => [] as Row[]),
    fetchTrashedRow: vi.fn(async () => [] as Row[]),
    listCollections: vi.fn(),
    createCollection: vi.fn(),
    patchCollection: vi.fn(),
    createRow: vi.fn(),
    patchRow: vi.fn(async (_w: unknown, id: RowId, input: { ifMatch: number }) => ({ row: rowOf(id, "x"), version: input.ifMatch + 1, overwrote: [] as PropertyId[] })),
    createProperty: vi.fn(),
    putProperty: vi.fn(),
    deleteProperty: vi.fn(),
    createView: vi.fn(),
    putView: vi.fn(),
    moveView: vi.fn(),
    duplicateView: vi.fn(),
    deleteView: vi.fn(),
    duplicateRow: vi.fn(),
    trashRow: vi.fn(async () => ({ trashedIds: [] })),
    restoreRow: vi.fn(),
    duplicateCollection: vi.fn(),
    trashCollection: vi.fn(),
    restoreCollection: vi.fn(),
  };
}
type FakeApi = ReturnType<typeof makeApi>;

function deferred<T>() {
  let resolve: (v: T) => void = () => undefined;
  let reject: (e: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function loaded(api: FakeApi = makeApi()) {
  let n = 0;
  const store = createDatabaseStore({ api: api as unknown as DatabaseApi, accountIndex: () => 0, newId: () => `id-${++n}` });
  store.actions.bind({ userId: U1, workspaceId: WS });
  await store.actions.loadCollection(C);
  return { store, api, state: () => store.getState() };
}

function event(name: string, fields: object, extra: object = {}): ServerEventMessage {
  const base = { type: "event", seq: 1, prev: 0, at: AT, workspaceId: WS, teamId: TEAM, actor: { kind: "user", id: U2 }, event: name };
  const parsed = WsServerMessage.parse({ ...base, ...fields, ...extra });
  if (parsed.type !== "event" || parsed.event.startsWith("comment.")) throw new Error("not a page or database event");
  return parsed as ServerEventMessage;
}

const rowUpdated = (version: number, value: string, extra: object = {}) =>
  event("row.updated", { collectionId: C, rowId: R1, version, changedIds: [TAG], changed: { [TAG]: value } }, extra);
const flush = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("database store: rows", () => {
  it("loads the bundle and every row page, and exposes them through the selectors", async () => {
    const { state } = await loaded();
    expect(databaseSelectors.status(state(), C)).toBe("ready");
    expect(databaseSelectors.bundle(state(), C)?.views).toHaveLength(1);
    expect(state().rowIdsByCollection[C]).toEqual([R1, R2, R3]);
    expect(databaseSelectors.properties(state(), C).map((p) => p.name)).toEqual(["Name", "Tag"]);
    expect(databaseSelectors.rowCollection(state(), R2)).toBe(C);
  });

  it("createRow sends status defaults only without a template, so a template's status wins", async () => {
    const api = makeApi();
    const bundle = bundleOf(C);
    const statusId = uid(23);
    const todo = uid(32);
    const status = { v: 1, id: statusId, name: "Status", type: "status", config: { options: [{ id: todo, name: "Idea", color: "gray" }], groups: [{ id: "to_do", name: "To-do", color: "gray", optionIds: [todo] }, { id: "in_progress", name: "In progress", color: "blue", optionIds: [] }, { id: "complete", name: "Complete", color: "green", optionIds: [] }], defaultOptionId: todo } };
    api.fetchBundle.mockResolvedValue(CollectionBundle.parse({ ...bundle, properties: [...bundle.properties, { collectionId: C, def: status, position: "a2", version: 1 }] }));
    api.createRow.mockResolvedValue({ row: rowOf(R1, "x") });
    const { store } = await loaded(api);
    const ref = { collectionId: C, viewId: V };
    await store.actions.createRow(ref, { templateId: null });
    await store.actions.createRow(ref, { templateId: uid(60) as never });
    expect(api.createRow.mock.calls.map((c) => c[2])).toEqual([{ props: { [statusId]: todo } }, { templateId: uid(60) }]);
  });

  it("patchRow applies at once and sends If-Match = the row's local version", async () => {
    const { store, api, state } = await loaded();
    const reply = deferred<Awaited<ReturnType<FakeApi["patchRow"]>>>();
    api.patchRow.mockReturnValueOnce(reply.promise);
    store.actions.patchRow(R1, { [TAG]: OB });
    expect(state().rows[R1]?.props[TAG]).toBe(OB);
    expect(api.patchRow).toHaveBeenCalledWith({ account: 0, userId: U1, workspaceId: WS, clientMutationId: "id-1" }, R1, { props: { [TAG]: OB }, ifMatch: 3 });
    expect(Object.keys(state().pending)).toEqual(["id-1"]);
    reply.resolve({ row: rowOf(R1, "Alpha", { tag: OB, version: 4 }), version: 4, overwrote: [] });
    await flush();
    expect(state().rows[R1]?.version).toBe(4);
    expect(state().pending).toEqual({});
  });

  it("own echo drops pending and adopts the version without re-applying", async () => {
    const { store, api, state } = await loaded();
    api.patchRow.mockReturnValueOnce(new Promise(() => undefined));
    store.actions.patchRow(R1, { [TAG]: OB });
    store.actions.applyEvent(rowUpdated(4, OB, { clientMutationId: "id-1" }));
    expect(state().pending).toEqual({});
    expect(state().rows[R1]).toMatchObject({ version: 4, props: { [TAG]: OB } });
  });

  it("another user's higher version applies and a lower or equal one is ignored", async () => {
    const { store, state } = await loaded();
    store.actions.applyEvent(rowUpdated(2, OB));
    expect(state().rows[R1]?.props[TAG]).toBe(OA);
    store.actions.applyEvent(rowUpdated(3, OB));
    expect(state().rows[R1]?.props[TAG]).toBe(OA);
    store.actions.applyEvent(rowUpdated(5, OB));
    expect(state().rows[R1]).toMatchObject({ version: 5, props: { [TAG]: OB } });
  });

  it("a row.updated without the value refetches that row", async () => {
    const { store, api } = await loaded();
    store.actions.applyEvent(event("row.updated", { collectionId: C, rowId: R1, version: 6, changedIds: [TAG] }));
    await flush();
    expect(api.fetchRows).toHaveBeenCalledWith(expect.anything(), C, [R1]);
  });

  it("an API error rolls the value back and raises a notice with the code", async () => {
    const { store, api, state } = await loaded();
    api.patchRow.mockRejectedValueOnce(new ApiError("FORBIDDEN", "no", { status: 403 }));
    store.actions.patchRow(R1, { [TAG]: OB });
    expect(state().rows[R1]?.props[TAG]).toBe(OB);
    await flush();
    expect(state().rows[R1]?.props[TAG]).toBe(OA);
    expect(state().pending).toEqual({});
    expect(databaseSelectors.notices(state())[0]).toMatchObject({ kind: "error", code: "FORBIDDEN" });
  });

  it("a non-empty overwrote list raises a notice", async () => {
    const { store, api, state } = await loaded();
    api.patchRow.mockResolvedValueOnce({ row: rowOf(R1, "Alpha", { tag: OB, version: 6 }), version: 6, overwrote: [TAG] });
    store.actions.patchRow(R1, { [TAG]: OB });
    await flush();
    expect(databaseSelectors.notices(state())).toMatchObject([{ kind: "info" }]);
    expect(state().rows[R1]?.version).toBe(6);
  });

  it("option-create then patchRow: the PATCH leaves only after the PUT resolves", async () => {
    const { store, api, state } = await loaded();
    const put = deferred<unknown>();
    api.putProperty.mockReturnValueOnce(put.promise);
    const options = [{ id: OA, name: "A", color: "blue" as const }, { id: OB, name: "B", color: "red" as const }, { id: uid(32), name: "C", color: "green" as const }];
    const saved = store.actions.updateProperty(TAG, { name: "Tag", type: "select", config: { options } as never });
    const after = saved.then(() => store.actions.patchRow(R1, { [TAG]: uid(32) }));
    await flush();
    expect(api.putProperty).toHaveBeenCalledTimes(1);
    expect(api.putProperty).toHaveBeenCalledWith(expect.anything(), TAG, { doc: expect.objectContaining({ name: "Tag" }), ifMatch: 1 });
    expect(api.patchRow).not.toHaveBeenCalled();
    const current = state().properties[C]?.find((p) => p.def.id === TAG);
    put.resolve({ property: { ...current, version: 2 }, convertedRows: 0 });
    await after;
    expect(api.patchRow).toHaveBeenCalledTimes(1);
    expect(state().properties[C]?.find((p) => p.def.id === TAG)?.version).toBe(2);
  });

  const o1 = { id: uid(33), name: "a", color: "default" as const };
  const o2 = { id: uid(34), name: "b", color: "default" as const };
  const ttag = (s: ReturnType<ReturnType<typeof createDatabaseStore>["getState"]>) => s.properties[C]!.find((p) => p.def.id === TAG)!;
  const asText = async () => {
    const api = makeApi();
    const bundle = bundleOf(C);
    const properties = bundle.properties.map((p) => (p.def.id === TAG ? { ...p, def: { v: 1 as const, id: TAG, name: "Tag", type: "text" as const, config: {} } } : p));
    api.fetchBundle.mockResolvedValue({ ...bundle, properties });
    return loaded(api);
  };

  it("a type change adopts the server's options, and a rename queued meanwhile keeps and sends them", async () => {
    const { store, api, state } = await asText();
    const first = deferred<unknown>();
    api.putProperty.mockReturnValueOnce(first.promise).mockReturnValueOnce(new Promise(() => undefined));
    void store.actions.updateProperty(TAG, { name: "Tag", type: "select", config: { options: [] } });
    void store.actions.updateProperty(TAG, { name: "Renamed", type: "select", config: { options: [] } });
    const cur = ttag(state());
    first.resolve({ property: { ...cur, version: 2, def: { ...cur.def, name: "Tag", config: { options: [o1, o2] } } }, convertedRows: 0 });
    await flush();
    expect(ttag(state()).def).toMatchObject({ name: "Renamed", config: { options: [o1, o2] } });
    expect(api.putProperty).toHaveBeenLastCalledWith(expect.anything(), TAG, { doc: { name: "Renamed", type: "select", config: { options: [o1, o2] } }, ifMatch: 2 });
  });

  it("a type change response does not adopt the config when the local type has moved on", async () => {
    const { store, api, state } = await asText();
    const first = deferred<unknown>();
    api.putProperty.mockReturnValueOnce(first.promise).mockReturnValueOnce(new Promise(() => undefined));
    void store.actions.updateProperty(TAG, { name: "Tag", type: "select", config: { options: [] } });
    const sent = ttag(state());
    void store.actions.updateProperty(TAG, { name: "Tag", type: "number", config: { format: "number" } });
    first.resolve({ property: { ...sent, version: 2, def: { ...sent.def, config: { options: [o1] } } }, convertedRows: 0 });
    await flush();
    expect(ttag(state()).def).toMatchObject({ type: "number", config: { format: "number" } });
    expect(api.putProperty).toHaveBeenLastCalledWith(expect.anything(), TAG, { doc: { name: "Tag", type: "number", config: { format: "number" } }, ifMatch: 2 });
  });

  it("trashRow removes the row at once, rolls back on error, and keeps it removed on success", async () => {
    const { store, api, state } = await loaded();
    api.trashRow.mockRejectedValueOnce(new ApiError("FORBIDDEN", "no", { status: 403 }));
    store.actions.trashRow(R1);
    expect(state().rowIdsByCollection[C]).not.toContain(R1);
    expect(state().rowIdsByCollection[C]).toEqual([R2, R3]);
    await flush();
    expect(state().rows[R1]).toBeDefined();
    expect(databaseSelectors.isRowTrashed(state(), R1)).toBe(false);
    expect(state().rowIdsByCollection[C]).toEqual([R1, R2, R3]);
    expect(databaseSelectors.notices(state())[0]).toMatchObject({ code: "FORBIDDEN" });

    api.trashRow.mockReturnValueOnce(new Promise(() => undefined));
    store.actions.trashRow(R2);
    const cmid = Object.keys(state().pending)[0] ?? "";
    store.actions.applyEvent(event("page.trashed", { pageId: R2, pageIds: [R2], parentType: "collection", parentPageId: C }, { clientMutationId: cmid }));
    expect(state().pending).toEqual({});
    expect(state().rowIdsByCollection[C]).not.toContain(R2);
  });
});

describe("database store: new rows under a query, trash and restore", () => {
  const ref = { collectionId: C, viewId: V };
  const ids = (s: Parameters<typeof databaseSelectors.viewRows>[0]) => databaseSelectors.viewRows(s, ref, CTX).map((r) => r.id);

  it("a row created from a view stays in it under a filter it misses, until the query changes", async () => {
    const { store, api, state } = await loaded();
    const R4 = uid(53) as RowId;
    api.putView.mockReturnValue(new Promise(() => undefined));
    store.actions.updateView(V, (v) => ({ ...v, filter: { type: "group", operator: "and", filters: [{ type: "property", propertyId: TAG, operator: "enum_is", value: { type: "option", optionId: OA as OptionId } }] } }));
    api.createRow.mockResolvedValueOnce({ row: rowOf(R4, "", { position: "a3" }) });
    await store.actions.createRow(ref);
    expect(ids(state())).toEqual([R1, R4]);
    store.actions.setSearch(V, "alpha");
    expect(ids(state())).toEqual([R1]);
  });

  it("a database restored from Trash is ready again, not 'No access or deleted'", async () => {
    const { store, state } = await loaded();
    store.actions.applyEvent(event("page.trashed", { pageId: C, pageIds: [C], parentType: "page", parentPageId: null }));
    expect(state().status[C]).toBe("not_found");
    store.actions.applyEvent(event("page.restored", { pageId: C, pageIds: [C], parentType: "page", parentPageId: null, position: "a0" }));
    await flush();
    expect(state().status[C]).toBe("ready");
    expect(ids(state())).toEqual([R1, R2, R3]);
  });

  it("page.trashed keeps the row's data outside views; page.restored refetches it", async () => {
    const { store, api, state } = await loaded();
    store.actions.applyEvent(event("page.trashed", { pageId: R1, pageIds: [R1], parentType: "collection", parentPageId: C }));
    expect(state().rows[R1]).toBeDefined();
    expect(databaseSelectors.isRowTrashed(state(), R1)).toBe(true);
    expect(ids(state())).toEqual([R2, R3]);
    store.actions.applyEvent(event("page.restored", { pageId: R1, pageIds: [R1], parentType: "collection", parentPageId: C, position: "a0" }));
    await flush();
    expect(databaseSelectors.isRowTrashed(state(), R1)).toBe(false);
    expect(api.fetchRows).toHaveBeenCalledWith(expect.anything(), C, [R1]);
  });
});

describe("database store: pins, undo and trashed rows", () => {
  const ref = { collectionId: C, viewId: V };
  const R4 = uid(53) as RowId;

  async function pinned() {
    const loadedStore = await loaded();
    loadedStore.api.putView.mockReturnValue(new Promise(() => undefined));
    loadedStore.api.createRow.mockResolvedValueOnce({ row: rowOf(R4, "", { position: "a3" }) });
    await loadedStore.store.actions.createRow(ref);
    return loadedStore;
  }

  it("setQuick and a query change of the view let go of pinned rows; a width change keeps them", async () => {
    const { store, state } = await pinned();
    store.actions.updateView(V, (c) => ({ ...c, widths: { [TITLE]: 200 } }));
    expect(state().local[V]?.pinned).toEqual([R4]);
    store.actions.setQuick(V, {});
    expect(state().local[V]?.pinned).toEqual([]);

    const again = await pinned();
    again.store.actions.updateView(V, (c) => ({ ...c, sorts: [{ propertyId: TITLE, direction: "ascending" }] }));
    expect(again.state().local[V]?.pinned).toEqual([]);
  });

  it("trashRow then restoreRow (Undo) keeps the row's data, shows it again and refetches it", async () => {
    const { store, api, state } = await loaded();
    store.actions.trashRow(R1);
    expect(databaseSelectors.isRowTrashed(state(), R1)).toBe(true);
    api.fetchRows.mockResolvedValueOnce([ROWS[0]!]);
    await store.actions.restoreRow(R1, C);
    await flush();
    expect(state().rows[R1]).toBeDefined();
    expect(databaseSelectors.isRowTrashed(state(), R1)).toBe(false);
    expect(state().rowIdsByCollection[C]).toEqual([R1, R2, R3]);
    expect(api.fetchRows).toHaveBeenCalledWith(expect.anything(), C, [R1]);
  });

  it("patchRow on a trashed row sends nothing", async () => {
    const { store, api } = await loaded();
    store.actions.trashRow(R1);
    store.actions.patchRow(R1, { [TAG]: OB });
    expect(api.patchRow).not.toHaveBeenCalled();
  });

  it("showTrashedRow reads a trashed row into the store, outside every view", async () => {
    const { store, api, state } = await loaded();
    api.fetchTrashedRow.mockResolvedValueOnce([rowOf(R4, "Gone", { position: "a3" })]);
    await store.actions.showTrashedRow(R4, C);
    expect(api.fetchTrashedRow).toHaveBeenCalledWith(expect.anything(), C, R4);
    expect(databaseSelectors.rowCollection(state(), R4)).toBe(C);
    expect(databaseSelectors.isRowTrashed(state(), R4)).toBe(true);
    expect(state().rowIdsByCollection[C]).toEqual([R1, R2, R3]);
  });
});

describe("database selectors: member names", () => {
  const BY = uid(22) as PropertyId;
  const ref = { collectionId: C, viewId: V };
  const named = (a: string, b: string): QueryContext => ({ ...CTX, people: new Map([[U1, a], [U2, b]]) });

  async function sortedByCreator() {
    const api = makeApi();
    const bundle = bundleOf(C);
    api.fetchBundle.mockResolvedValue(
      CollectionBundle.parse({
        ...bundle,
        properties: [...bundle.properties, { collectionId: C, def: { v: 1, id: BY, name: "Created by", type: "created_by", config: {} }, position: "a2", version: 1 }],
        views: bundle.views.map((view) => ({ ...view, config: { ...view.config, sorts: [{ propertyId: BY, direction: "ascending" }] } })),
      }),
    );
    api.fetchAllRows.mockResolvedValue({ rows: [rowOf(R1, "Alpha"), { ...rowOf(R2, "Beta", { position: "a1" }), createdBy: U2 }], truncated: false });
    return (await loaded(api)).state;
  }

  it("re-sorts when the context gets names", async () => {
    const state = await sortedByCreator();
    const before = databaseSelectors.viewRows(state(), ref, { ...CTX, people: new Map() });
    expect(before.map((r) => r.id)).toEqual([R1, R2]);
    expect(databaseSelectors.viewRows(state(), ref, named("Bob", "Alice")).map((r) => r.id)).toEqual([R2, R1]);
  });

  it("keeps the same result for another map with the same names", async () => {
    const state = await sortedByCreator();
    const first = databaseSelectors.viewRows(state(), ref, named("Bob", "Alice"));
    expect(databaseSelectors.viewRows(state(), ref, named("Bob", "Alice"))).toBe(first);
  });
});

describe("database store: views and properties", () => {
  type Change = Parameters<DatabaseActions["updateView"]>[1];
  const widen = (width: number): Change => (c) => ({ ...c, widths: { ...c.widths, [TITLE]: width } });
  const sortBy: Change = (c) => ({ ...c, sorts: [{ propertyId: TITLE, direction: "descending" }] });

  it("two quick updateView calls: one PUT in flight, the second sent with the first response's version, final config kept", async () => {
    const { store, api, state } = await loaded();
    const first = deferred<unknown>();
    const view = state().views[V];
    api.putView.mockReturnValueOnce(first.promise);
    store.actions.updateView(V, sortBy);
    await vi.advanceTimersByTimeAsync(300);
    expect(api.putView).toHaveBeenCalledTimes(1);
    store.actions.updateView(V, widen(200));
    await vi.advanceTimersByTimeAsync(500);
    expect(api.putView).toHaveBeenCalledTimes(1);
    api.putView.mockResolvedValueOnce({ view: { ...view, version: 3 } });
    first.resolve({ view: { ...view, version: 2 } });
    await flush();
    expect(api.putView).toHaveBeenCalledTimes(2);
    expect(api.putView.mock.calls[0]?.[2]).toMatchObject({ ifMatch: 1 });
    expect(api.putView.mock.calls[1]?.[2]).toMatchObject({ ifMatch: 2 });
    expect(api.putView.mock.calls[1]?.[2]?.config).toMatchObject({ sorts: [{ propertyId: TITLE }], widths: { [TITLE]: 200 } });
    expect(state().views[V]).toMatchObject({ version: 3, config: { widths: { [TITLE]: 200 }, sorts: [{ direction: "descending" }] } });
    expect(state().notices).toEqual([]);
    expect(state().pending).toEqual({});
  });

  it("an own view echo does not clobber a newer optimistic config", async () => {
    const { store, api, state } = await loaded();
    const first = deferred<unknown>();
    const view = state().views[V]!;
    api.putView.mockReturnValueOnce(first.promise);
    store.actions.updateView(V, sortBy);
    await vi.advanceTimersByTimeAsync(300);
    expect(api.putView).toHaveBeenCalledTimes(1);
    const cmid = Object.keys(state().pending)[0] ?? "";
    // A newer optimistic edit lands while the first PUT is still in flight.
    store.actions.updateView(V, widen(120));
    expect(state().views[V]?.config.widths[TITLE]).toBe(120);
    // The first write's own echo arrives with its older config; only the version is adopted.
    store.actions.applyEvent(
      event(
        "view.updated",
        { collectionId: C, viewId: V, hostPageId: null, version: 2, view: { ...view, version: 2, config: { ...view.config, sorts: [{ propertyId: TITLE, direction: "descending" }] } } },
        { clientMutationId: cmid },
      ),
    );
    expect(state().views[V]).toMatchObject({ version: 2, config: { widths: { [TITLE]: 120 }, sorts: [{ direction: "descending" }] } });
    expect(state().pending).toEqual({});

    api.putView.mockResolvedValueOnce({ view: { ...view, version: 3, config: { ...view.config, widths: { [TITLE]: 120 }, sorts: [{ propertyId: TITLE, direction: "descending" }] } } });
    first.resolve({ view: { ...view, version: 2, config: { ...view.config, sorts: [{ propertyId: TITLE, direction: "descending" }] } } });
    await flush();
    await vi.advanceTimersByTimeAsync(600);
    expect(state().views[V]).toMatchObject({ version: 3, config: { widths: { [TITLE]: 120 }, sorts: [{ direction: "descending" }] } });
    expect(state().notices).toEqual([]);
  });

  it("a 409 STALE_VERSION rolls the view back, raises a notice and refetches the bundle", async () => {
    const { store, api, state } = await loaded();
    api.putView.mockRejectedValueOnce(new ApiError("STALE_VERSION", "stale", { status: 409 }));
    store.actions.updateView(V, sortBy);
    expect(state().views[V]?.config.sorts).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(300);
    expect(state().views[V]?.config.sorts).toEqual([]);
    expect(databaseSelectors.notices(state())[0]).toMatchObject({ code: "STALE_VERSION" });
    expect(api.fetchBundle).toHaveBeenCalledTimes(2);
  });

  it("title sort and title filter run through the query row, including a row whose title value is missing", async () => {
    const { store, state } = await loaded();
    const ref = { collectionId: C, viewId: V };
    store.actions.updateView(V, sortBy);
    expect(databaseSelectors.viewRows(state(), ref, CTX).map((r) => r.id)).toEqual([R3, R2, R1]);
    store.actions.updateView(V, (c) => ({
      ...c,
      sorts: [],
      filter: { type: "group", operator: "and", filters: [{ type: "property", propertyId: TITLE, operator: "string_contains", value: { type: "exact", value: "mma" } }] },
    }));
    expect(databaseSelectors.viewRows(state(), ref, CTX).map((r) => r.id)).toEqual([R3]);
    store.actions.setSearch(V, "alp");
    expect(databaseSelectors.viewRows(state(), ref, CTX)).toEqual([]);
    expect(databaseSelectors.viewRows(state(), ref, CTX)).toBe(databaseSelectors.viewRows(state(), ref, CTX));
  });
});

describe("database store: scope, reset and removals", () => {
  it("bind to another user empties the state and a queued debounced PUT is never sent", async () => {
    const { store, api, state } = await loaded();
    store.actions.updateView(V, (c) => ({ ...c, sorts: [{ propertyId: TITLE, direction: "ascending" }] }));
    store.actions.bind({ userId: U2, workspaceId: WS });
    await vi.advanceTimersByTimeAsync(2000);
    expect(api.putView).not.toHaveBeenCalled();
    expect(state()).toMatchObject({ rows: {}, views: {}, collections: {}, status: {}, pending: {}, notices: [] });
    expect(state().scope).toEqual({ userId: U2, workspaceId: WS });
  });

  it("a result that lands after a scope change is dropped", async () => {
    const { store, api, state } = await loaded();
    const slow = deferred<{ rows: Row[]; truncated: boolean }>();
    api.fetchAllRows.mockReturnValueOnce(slow.promise);
    const pending = store.actions.loadCollection(C2);
    store.actions.bind({ userId: U2, workspaceId: WS });
    slow.resolve({ rows: ROWS, truncated: false });
    await pending;
    expect(state().collections).toEqual({});
  });

  it("accountLost for the bound user empties the state; another user's loss does not", async () => {
    const { store, state } = await loaded();
    store.actions.accountLost(U2);
    expect(Object.keys(state().rows)).toHaveLength(3);
    store.actions.accountLost(U1);
    expect(state()).toMatchObject({ rows: {}, collections: {}, scope: null });
  });

  it("onReset refetches the bundle and rows of every loaded collection", async () => {
    const { store, api } = await loaded();
    await store.actions.loadCollection(C2);
    api.fetchBundle.mockClear();
    store.actions.onReset();
    await flush();
    expect(api.fetchBundle.mock.calls.map((c) => c[1]).sort()).toEqual([C, C2].sort());
    expect(api.fetchAllRows).toHaveBeenCalledTimes(4);
  });

  it("a reset refetch that answers 404 drops that collection's rows, views, properties and pending", async () => {
    const { store, api, state } = await loaded();
    api.patchRow.mockReturnValueOnce(new Promise(() => undefined));
    store.actions.patchRow(R1, { [TAG]: OB });
    api.fetchBundle.mockRejectedValueOnce(new ApiError("NOT_FOUND", "gone", { status: 404 }));
    store.actions.onReset();
    await flush();
    expect(databaseSelectors.status(state(), C)).toBe("not_found");
    expect(state()).toMatchObject({ rows: {}, views: {}, properties: {}, pending: {} });
    expect(state().rowIdsByCollection[C]).toBeUndefined();
  });

  it("page.left listing the database and its rows drops both", async () => {
    const { store, state } = await loaded();
    store.actions.applyEvent(event("page.left", { pageId: C, pageIds: [C, R1, R2, R3] }));
    expect(state()).toMatchObject({ rows: {}, collections: {}, views: {}, properties: {} });
    expect(databaseSelectors.status(state(), C)).toBe("not_found");
  });

  it("page.trashed of one row removes just that row; page.moved refetches the moved rows", async () => {
    const { store, api, state } = await loaded();
    store.actions.applyEvent(event("page.trashed", { pageId: R1, pageIds: [R1], parentType: "collection", parentPageId: C }));
    expect(state().rowIdsByCollection[C]).toEqual([R2, R3]);
    store.actions.applyEvent(event("page.moved", { pageId: C, fromTeamId: TEAM, parentType: "team", parentPageId: null, position: "a0", version: 4, movedIds: [C, R2] }));
    await flush();
    expect(api.fetchBundle).toHaveBeenCalledTimes(2);
    expect(api.fetchRows).toHaveBeenCalledWith(expect.anything(), C, [R2]);
  });

  it("property.created with its object is inserted; property.deleted removes it; a view event without its object refetches", async () => {
    const { store, api, state } = await loaded();
    const extra = { collectionId: C, def: { v: 1, id: uid(22), name: "Note", type: "text", config: {} }, position: "a2", version: 1 };
    store.actions.applyEvent(event("property.created", { collectionId: C, propertyId: uid(22), version: 1, collectionVersion: 2, property: extra, valuesConverted: false }));
    expect(state().properties[C]).toHaveLength(3);
    store.actions.applyEvent(event("property.deleted", { collectionId: C, propertyId: uid(22), collectionVersion: 3 }));
    expect(state().properties[C]).toHaveLength(2);
    store.actions.applyEvent(event("view.updated", { collectionId: C, viewId: V, hostPageId: null, version: 9 }));
    await flush();
    expect(api.fetchBundle).toHaveBeenCalledTimes(2);
  });
});

describe("database store: new views", () => {
  it("a new board shows only the title on its cards", async () => {
    const { store, api } = await loaded();
    api.createView.mockResolvedValueOnce({ view: bundleOf(C, uid(41)).views[0] });
    await store.actions.createView(C, { name: "Board", type: "board" });
    expect(api.createView).toHaveBeenCalledWith(expect.anything(), C, expect.objectContaining({ config: expect.objectContaining({ visible: [TITLE] }) }));
  });

  it("shows every property and goes after the last view", async () => {
    const { store, api } = await loaded();
    const second = uid(41) as ViewId;
    api.createView.mockResolvedValueOnce({ view: { ...bundleOf(C, second).views[0], position: "a1" } });
    await store.actions.createView(C, { name: "Table", type: "table" });
    expect(api.createView).toHaveBeenCalledWith(expect.anything(), C, { name: "Table", type: "table", config: { visible: [TITLE, TAG] }, afterViewId: V });
  });

  async function unloaded(api: FakeApi) {
    const store = createDatabaseStore({ api: api as unknown as DatabaseApi, accountIndex: () => 0, newId: () => "id-1" });
    store.actions.bind({ userId: U1, workspaceId: WS });
    api.createView.mockResolvedValueOnce({ view: bundleOf(C, uid(41)).views[0] });
    await store.actions.createView(C, { name: "Linked", type: "table" });
    return store;
  }

  it("a linked view of a database that was never loaded reads it and shows every property in position order", async () => {
    const api = makeApi();
    const bundle = bundleOf(C);
    api.fetchBundle.mockResolvedValueOnce({ ...bundle, properties: [...bundle.properties].reverse() });
    await unloaded(api);
    expect(api.createView).toHaveBeenCalledWith(expect.anything(), C, { name: "Linked", type: "table", config: { visible: [TITLE, TAG] } });
  });

  it("still creates the view with the input config when that read fails", async () => {
    const api = makeApi();
    api.fetchBundle.mockRejectedValueOnce(new ApiError("INTERNAL", "down", { status: 500 }));
    await unloaded(api);
    expect(api.createView).toHaveBeenCalledWith(expect.anything(), C, { name: "Linked", type: "table" });
  });
});
