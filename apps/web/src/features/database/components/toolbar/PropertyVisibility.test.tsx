// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../../test/dom.ts";
import { databaseActions, databaseStore } from "../../store.ts";
import { CALC, COLLECTION, NOTES, TAG, TITLE, USER, VIEW, WS } from "../values/test-api.ts";
import { PropertyVisibility } from "./PropertyVisibility.tsx";

vi.mock("../../store.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../store.ts")>();
  const { fakeApi: api } = await import("../values/test-api.ts");
  const store = real.createDatabaseStore({ api, accountIndex: () => 0, newId: () => crypto.randomUUID() });
  return { ...real, databaseStore: store, databaseActions: store.actions };
});

setupDom();

const DB_REF = { collectionId: COLLECTION, viewId: VIEW };
const visible = () => databaseStore.getState().views[VIEW]?.config.visible;

beforeEach(async () => {
  databaseActions.bind(null);
  databaseActions.bind({ userId: USER, workspaceId: WS });
  await databaseActions.loadCollection(COLLECTION);
});

describe("PropertyVisibility", () => {
  it("lists shown properties in view order and the rest under Hidden", () => {
    databaseActions.updateView(VIEW, (c) => ({ ...c, visible: [TAG, TITLE] }));
    render(<PropertyVisibility dbRef={DB_REF} />);
    const shown = within(screen.getByRole("list", { name: "Shown properties" })).getAllByRole("listitem");
    expect(shown.map((li) => li.querySelector(".view-settings-prop-name")?.textContent)).toEqual(["Name", "Tag"]);
    const hidden = within(screen.getByRole("list", { name: "Hidden properties" })).getAllByRole("listitem");
    expect(hidden.map((li) => li.querySelector(".view-settings-prop-name")?.textContent)).toEqual(["Notes", "Calc"]);
  });

  it("Alt+Down on a handle moves the property down in the view's visible list", () => {
    render(<PropertyVisibility dbRef={DB_REF} />);
    fireEvent.keyDown(screen.getByRole("button", { name: "Reorder Notes" }), { key: "ArrowDown", altKey: true });
    expect(visible()).toEqual([TITLE, TAG, NOTES, CALC]);
  });

  it("the title is pinned first: no handle, disabled eye, and nothing can be moved above it", () => {
    databaseActions.updateView(VIEW, (c) => ({ ...c, visible: [NOTES, TITLE, TAG, CALC] }));
    render(<PropertyVisibility dbRef={DB_REF} />);
    expect(screen.queryByRole("button", { name: "Reorder Name" })).toBeNull();
    expect(screen.getByRole("button", { name: "Hide Name" })).toHaveProperty("disabled", true);
    fireEvent.keyDown(screen.getByRole("button", { name: "Reorder Tag" }), { key: "ArrowUp", altKey: true });
    expect(visible()).toEqual([TITLE, TAG, NOTES, CALC]);
  });

  it("a view without the title still reorders its shown properties", () => {
    databaseActions.updateView(VIEW, (c) => ({ ...c, visible: [TAG, NOTES, CALC] }));
    render(<PropertyVisibility dbRef={DB_REF} />);
    fireEvent.keyDown(screen.getByRole("button", { name: "Reorder Notes" }), { key: "ArrowUp", altKey: true });
    expect(visible()).toEqual([NOTES, TAG, CALC]);
  });

  it("the eye moves a property between Shown and Hidden, and showing appends it", () => {
    render(<PropertyVisibility dbRef={DB_REF} />);
    fireEvent.click(screen.getByRole("button", { name: "Hide Notes" }));
    expect(visible()).toEqual([TITLE, TAG, CALC]);
    expect(within(screen.getByRole("list", { name: "Hidden properties" })).getByText("Notes")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show Notes" }));
    expect(visible()).toEqual([TITLE, TAG, CALC, NOTES]);
    expect(screen.queryByRole("list", { name: "Hidden properties" })).toBeNull();
  });
});
