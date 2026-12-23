// @vitest-environment jsdom
import { PropertyId, PropertyResponse } from "@tn/core/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toastStore } from "../../../../common/ui/index.ts";
import { undoStack } from "../../../../common/undo/index.ts";
import { databaseActions, databaseSelectors, databaseStore } from "../../store.ts";
import { CALC, COLLECTION, NOTES, ROW, TAG, TITLE, USER, VIEW, WS, bundle, fakeApi, uid } from "../values/test-api.ts";
import { deletePropertyWithUndo, filterBy } from "./propertyOps.ts";

vi.mock("../../store.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../store.ts")>();
  const { fakeApi: api } = await import("../values/test-api.ts");
  const store = real.createDatabaseStore({ api, accountIndex: () => 0, newId: () => crypto.randomUUID() });
  return { ...real, databaseStore: store, databaseActions: store.actions };
});

const DB_REF = { collectionId: COLLECTION, viewId: VIEW };
const COPY = PropertyId.parse(uid(24));

const defs = () => databaseSelectors.properties(databaseStore.getState(), COLLECTION);
const visible = () => databaseSelectors.view(databaseStore.getState(), VIEW)?.config.visible;
const notes = () => defs().find((d) => d.id === NOTES)!;
const response = (id: PropertyId) =>
  PropertyResponse.parse({ property: { collectionId: COLLECTION, def: { v: 1, id, name: "Notes", type: "text", config: {} }, position: "a9", version: 1 } });

beforeEach(async () => {
  vi.clearAllMocks();
  undoStack.clear();
  toastStore.clear();
  // Writes that never answer keep the optimistic state in place.
  vi.mocked(fakeApi.patchRow).mockReturnValue(new Promise(() => undefined));
  vi.mocked(fakeApi.putView).mockReturnValue(new Promise(() => undefined));
  vi.mocked(fakeApi.createProperty).mockResolvedValue(response(COPY));
  vi.mocked(fakeApi.deleteProperty).mockResolvedValue(response(NOTES));
  databaseActions.bind(null);
  databaseActions.bind({ userId: USER, workspaceId: WS });
  await databaseActions.loadCollection(COLLECTION);
  expect(bundle().views[0]?.config.visible).toEqual([TITLE, NOTES, TAG, CALC]);
});

describe("deletePropertyWithUndo", () => {
  it("brings back the values, the formula references and the column's place under a new id", async () => {
    deletePropertyWithUndo(DB_REF, notes());
    await undoStack.undoLast();

    expect(defs().map((d) => d.id)).toContain(COPY);
    expect(databaseStore.getState().rows[ROW]?.props[COPY]).toEqual([{ text: "Old" }]);
    const calc = defs().find((d) => d.id === CALC);
    expect(calc?.type === "formula" && calc.config.expression).toBe(`prop("${COPY}")`);
    expect(visible()).toEqual([TITLE, COPY, TAG, CALC]);
  });

  it("makes no copy when undo is pressed in flight and the delete then fails", async () => {
    let fail: (error: Error) => void = () => undefined;
    vi.mocked(fakeApi.deleteProperty).mockReturnValue(new Promise((_, reject) => (fail = reject)));
    deletePropertyWithUndo(DB_REF, notes());
    expect(toastStore.getState().map((t) => t.message)).not.toContain("Property deleted");
    const undone = undoStack.undoLast();
    fail(new Error("offline"));
    await undone;

    expect(fakeApi.createProperty).not.toHaveBeenCalled();
    expect(defs().filter((d) => d.name === "Notes").map((d) => d.id)).toEqual([NOTES]);
  });

  it("drops the undo once the delete has failed", async () => {
    vi.mocked(fakeApi.deleteProperty).mockRejectedValue(new Error("offline"));
    deletePropertyWithUndo(DB_REF, notes());
    await vi.waitFor(() => expect(undoStack.undoLast()).toBeNull());
    expect(toastStore.getState().map((t) => t.message)).not.toContain("Property deleted");
    expect(fakeApi.createProperty).not.toHaveBeenCalled();
  });
});

describe("filterBy", () => {
  it("starts a text formula on contains, like a text property", () => {
    filterBy(DB_REF, defs().find((d) => d.id === CALC)!);
    const rule = databaseSelectors.view(databaseStore.getState(), VIEW)?.config.filter?.filters[0];
    expect(rule?.type === "property" && rule.operator).toBe("string_contains");
  });
});
