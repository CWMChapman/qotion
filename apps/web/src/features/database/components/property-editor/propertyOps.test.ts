import type { PropertyId } from "@tn/core/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { databaseActions, databaseStore } from "../../store.ts";
import { COLLECTION, NOTES, TAG, TITLE, USER, VIEW, WS } from "../values/test-api.ts";
import { freeName, placed, reorderVisible } from "./propertyOps.ts";

// The store singleton is bound to the fake api, so reorderVisible writes through the real view actions.
vi.mock("../../store.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../store.ts")>();
  const { fakeApi: api } = await import("../values/test-api.ts");
  const store = real.createDatabaseStore({ api, accountIndex: () => 0, newId: () => crypto.randomUUID() });
  return { ...real, databaseStore: store, databaseActions: store.actions };
});

const [A, B, C] = ["a", "b", "c"] as unknown as [PropertyId, PropertyId, PropertyId];

describe("property header operations", () => {
  it("freeName ignores case and numbers a copy from the given start", () => {
    expect(freeName("Notes", [{ id: "a", name: "notes" }], 2)).toBe("Notes 2");
    expect(freeName("Notes", [{ id: "a", name: "Notes" }, { id: "b", name: "Notes 2" }], 2)).toBe("Notes 3");
  });

  it("placed puts the id before or after the target, or last when the target is hidden", () => {
    expect(placed([A, B], C, { target: B, offset: 0 })).toEqual([A, C, B]);
    expect(placed([A, B], C, { target: A, offset: 1 })).toEqual([A, C, B]);
    expect(placed([C, A], C, { target: B, offset: 0 })).toEqual([A, C]);
  });
});

describe("reorderVisible", () => {
  const ref = { collectionId: COLLECTION, viewId: VIEW };
  const visible = () => databaseStore.getState().views[VIEW]?.config.visible;

  beforeEach(async () => {
    databaseActions.bind(null);
    databaseActions.bind({ userId: USER, workspaceId: WS });
    await databaseActions.loadCollection(COLLECTION);
  });

  it("keeps the title wherever it is placed, including off the first place", () => {
    reorderVisible(ref, [NOTES, TITLE, TAG]);
    expect(visible()?.slice(0, 3)).toEqual([NOTES, TITLE, TAG]);
  });

  it("drops hidden ids it is given and ids repeated", () => {
    const hidden = "hidden-id" as PropertyId;
    reorderVisible(ref, [TAG, hidden, TAG, TITLE]);
    expect(visible()).toEqual([TAG, TITLE]);
  });
});
