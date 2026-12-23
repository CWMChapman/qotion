// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CollectionBundle, PropertyId } from "@tn/core/contracts";
import { setupDom } from "../../../../test/dom.ts";
import { databaseActions } from "../../store.ts";
import { COLLECTION, TITLE, USER, VIEW, WS, bundle, fakeApi, rowOf, uid } from "../values/test-api.ts";
import { ViewBody } from "../view-body/ViewBody.tsx";

vi.mock("../../store.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../store.ts")>();
  const { fakeApi: api } = await import("../values/test-api.ts");
  const store = actual.createDatabaseStore({ api, accountIndex: () => 0, newId: () => "cmid-placeholder" });
  return { ...actual, databaseStore: store, databaseActions: store.actions };
});

setupDom();

const DUE = PropertyId.parse(uid(24));

/** The shared fixture with a date property and its one view switched to `type`; the one row has no title. */
function fixture(type: "table" | "calendar"): CollectionBundle {
  const base = bundle();
  const due = { collectionId: COLLECTION, def: { v: 1, id: DUE, name: "Due", type: "date", config: {} }, position: "a4", version: 1 };
  const views = base.views.map((v) => ({ ...v, config: { ...v.config, type, visible: [TITLE], calendarBy: DUE } }));
  return CollectionBundle.parse({ ...base, properties: [...base.properties, due], views });
}

describe("untitled rows", () => {
  it.each(["table", "calendar"] as const)("%s view reads Untitled in grey for an empty title", async (type) => {
    const today = new Date().toLocaleDateString("en-CA");
    vi.mocked(fakeApi.fetchBundle).mockResolvedValue(fixture(type));
    vi.mocked(fakeApi.fetchAllRows).mockResolvedValue({ rows: [rowOf({ [DUE]: { start: today } }, 3, "")], truncated: false });
    await databaseActions.bind({ userId: USER, workspaceId: WS });
    await databaseActions.loadCollection(COLLECTION, { viewId: VIEW });
    render(<ViewBody dbRef={{ collectionId: COLLECTION, viewId: VIEW }} onOpen={() => undefined} />);

    expect(screen.getByText("Untitled").classList.contains("placeholder")).toBe(true);
  });
});
