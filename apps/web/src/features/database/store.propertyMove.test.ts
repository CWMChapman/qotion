import { CollectionBundle, type CollectionId, Property, type PropertyId, type UserId, type ViewId, type WorkspaceId, WsServerMessage } from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../../common/api/index.ts";
import type { DatabaseApi } from "./api.ts";
import { type ServerEventMessage, createDatabaseStore, databaseSelectors } from "./store.ts";

const uid = (n: number): string => `01950000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const WS = uid(1) as WorkspaceId;
const U1 = uid(2) as UserId;
const U2 = uid(3) as UserId;
const TEAM = uid(4);
const C = uid(10) as CollectionId;
const [TITLE, ONE, TWO, THREE] = [20, 21, 22, 23].map((n) => uid(n) as PropertyId) as [PropertyId, PropertyId, PropertyId, PropertyId];
const V = uid(40) as ViewId;
const AT = "2026-12-09T10:00:00.000Z";

const prop = (id: PropertyId, name: string, at: { position: string; version?: number }) => ({
  collectionId: C,
  def: { v: 1, id, name, type: id === TITLE ? "title" : "text", config: {} },
  position: at.position,
  version: at.version ?? 1,
});

const BUNDLE = CollectionBundle.parse({
  collection: { id: C, workspaceId: WS, teamId: TEAM, title: "Tasks", description: "d", isInline: false, parentPageId: null, version: 1, createdAt: AT, updatedAt: AT },
  properties: [prop(TITLE, "Name", { position: "a0" }), prop(ONE, "One", { position: "a1" }), prop(TWO, "Two", { position: "a2" }), prop(THREE, "Three", { position: "a3" })],
  views: [{ collectionId: C, hostPageId: null, config: { v: 1, id: V, name: "T", type: "table", visible: [TITLE], widths: {}, sorts: [], quickFilters: [] }, position: "a0", version: 1 }],
});

async function loaded() {
  const api = {
    fetchBundle: vi.fn(async () => BUNDLE),
    fetchAllRows: vi.fn(async () => ({ rows: [], truncated: false })),
    moveProperty: vi.fn(async (_w: unknown, id: PropertyId) => ({ property: Property.parse(prop(id, "Moved", { position: "a3V", version: 2 })) })),
  };
  const store = createDatabaseStore({ api: api as unknown as DatabaseApi, accountIndex: () => 0, newId: () => "id-1" });
  store.actions.bind({ userId: U1, workspaceId: WS });
  await store.actions.loadCollection(C);
  const names = () => databaseSelectors.properties(store.getState(), C).map((d) => d.name);
  const known = (id: PropertyId) => store.getState().properties[C]?.find((p) => p.def.id === id);
  return { store, api, names, known };
}

function updated(id: PropertyId, position: string, version: number): ServerEventMessage {
  const base = { type: "event", seq: 1, prev: 0, at: AT, workspaceId: WS, teamId: TEAM, actor: { kind: "user", id: U2 }, event: "property.updated" };
  const property = prop(id, "Moved", { position, version });
  return WsServerMessage.parse({ ...base, collectionId: C, propertyId: id, version, collectionVersion: 5, valuesConverted: false, property }) as ServerEventMessage;
}

describe("database store: moveProperty", () => {
  it("shows the new order at once, then adopts the server position and version", async () => {
    const { store, api, names, known } = await loaded();
    const done = store.actions.moveProperty(THREE, ONE);
    expect(names()).toEqual(["Name", "One", "Three", "Two"]);
    expect(api.moveProperty).toHaveBeenCalledWith(expect.anything(), THREE, ONE);
    await done;
    expect(known(THREE)).toMatchObject({ position: "a3V", version: 2 });
  });

  it("moves to the front with null", async () => {
    const { store, names } = await loaded();
    const done = store.actions.moveProperty(TWO, null);
    expect(names()).toEqual(["Two", "Name", "One", "Three"]);
    await done;
  });

  it("an echo of the move is not dropped: it carries a newer version than the optimistic copy", async () => {
    const { store, api, known } = await loaded();
    api.moveProperty.mockReturnValueOnce(new Promise(() => undefined));
    void store.actions.moveProperty(THREE, ONE);
    store.actions.applyEvent(updated(THREE, "a1V", 2));
    expect(known(THREE)).toMatchObject({ position: "a1V", version: 2 });
  });

  it("a refused move puts the old place back and shows a notice", async () => {
    const { store, api, names } = await loaded();
    api.moveProperty.mockRejectedValueOnce(new ApiError("FORBIDDEN", "no", { status: 403 }));
    await store.actions.moveProperty(THREE, null);
    expect(names()).toEqual(["Name", "One", "Two", "Three"]);
    expect(databaseSelectors.notices(store.getState())[0]).toMatchObject({ code: "FORBIDDEN" });
  });

  it("a remote move re-sorts the list", async () => {
    const { store, names } = await loaded();
    store.actions.applyEvent(updated(ONE, "a2V", 2));
    expect(names()).toEqual(["Name", "Two", "Moved", "Three"]);
  });
});
