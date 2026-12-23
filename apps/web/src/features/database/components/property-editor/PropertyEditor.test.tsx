// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../../common/api/index.ts";
import { setupDom } from "../../../../test/dom.ts";
import { databaseActions, databaseStore } from "../../store.ts";
import { COLLECTION, CALC, NOTES, TAG, USER, VIEW, WS, fakeApi } from "../values/test-api.ts";
import { AddPropertyButton } from "./AddPropertyButton.tsx";
import { PropertyEditor } from "./PropertyEditor.tsx";

// The store singleton is bound to the fake api, so the real store and its optimistic writes run under test.
vi.mock("../../store.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../store.ts")>();
  const { fakeApi: api } = await import("../values/test-api.ts");
  const store = real.createDatabaseStore({ api, accountIndex: () => 0, newId: () => crypto.randomUUID() });
  return { ...real, databaseStore: store, databaseActions: store.actions };
});

setupDom();

const DB_REF = { collectionId: COLLECTION, viewId: VIEW };

beforeEach(async () => {
  vi.clearAllMocks();
  databaseActions.bind(null);
  databaseActions.bind({ userId: USER, workspaceId: WS });
  await databaseActions.loadCollection(COLLECTION);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("PropertyEditor", () => {
  it("renders no native select, for options or a number format", () => {
    for (const id of [TAG, CALC]) {
      const view = render(<PropertyEditor dbRef={DB_REF} propertyId={id} />);
      expect(view.container.querySelector("select")).toBeNull();
      view.unmount();
    }
  });

  it("shows the formula with property names and saves it with property ids", async () => {
    render(<PropertyEditor dbRef={DB_REF} propertyId={CALC} />);

    const formula = screen.getByLabelText("Formula");
    expect(formula).toHaveProperty("value", `prop("Notes")`);

    fireEvent.change(formula, { target: { value: `prop("Tag")` } });
    fireEvent.click(screen.getByRole("button", { name: "Save formula" }));

    await waitFor(() => expect(fakeApi.putProperty).toHaveBeenCalledTimes(1));
    const doc = vi.mocked(fakeApi.putProperty).mock.calls[0]?.[2].doc;
    expect(doc?.config).toEqual({ formulaVersion: 1, expression: `prop("${TAG}")` });
  });

  it("a rejected save keeps the typed formula and shows the error", async () => {
    vi.mocked(fakeApi.putProperty).mockRejectedValueOnce(new ApiError("VALIDATION_FAILED", "nope", { status: 400 }));
    render(<PropertyEditor dbRef={DB_REF} propertyId={CALC} />);

    fireEvent.change(screen.getByLabelText("Formula"), { target: { value: `prop("Tag")` } });
    fireEvent.click(screen.getByRole("button", { name: "Save formula" }));

    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("That value was not accepted"));
    expect(screen.getByLabelText("Formula")).toHaveProperty("value", `prop("Tag")`);
  });

  it("a formula that reads itself is refused however the call is spaced", () => {
    render(<PropertyEditor dbRef={DB_REF} propertyId={CALC} />);

    fireEvent.change(screen.getByLabelText("Formula"), { target: { value: `prop ( "Calc" )` } });
    fireEvent.click(screen.getByRole("button", { name: "Save formula" }));

    expect(screen.getByRole("alert").textContent).toBe("A formula cannot reference itself");
    expect(fakeApi.putProperty).not.toHaveBeenCalled();
  });

  it("an unknown property name is an inline error and nothing is saved", () => {
    render(<PropertyEditor dbRef={DB_REF} propertyId={CALC} />);

    fireEvent.change(screen.getByLabelText("Formula"), { target: { value: `prop("Nope")` } });
    fireEvent.click(screen.getByRole("button", { name: "Save formula" }));

    expect(screen.getByRole("alert").textContent).toContain('Unknown property "Nope"');
    expect(fakeApi.putProperty).not.toHaveBeenCalled();
  });

  it("does not save on a composing Enter, and saves the typed name when the panel closes", () => {
    const view = render(<PropertyEditor dbRef={DB_REF} propertyId={NOTES} />);
    const input = screen.getByLabelText("Property name");

    fireEvent.change(input, { target: { value: "Stage" } });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(fakeApi.putProperty).not.toHaveBeenCalled();

    view.unmount();
    expect(vi.mocked(fakeApi.putProperty).mock.calls.map((c) => c[2].doc.name)).toEqual(["Stage"]);
  });

  it("closing the panel without typing saves nothing, so a rename from elsewhere stands", async () => {
    const view = render(<PropertyEditor dbRef={DB_REF} propertyId={NOTES} />);
    // The name changes while the panel is open; the field's untouched draft is now stale.
    await act(() => databaseActions.updateProperty(NOTES, { name: "Remote", type: "text", config: {} }));
    vi.mocked(fakeApi.putProperty).mockClear();

    view.unmount();
    expect(fakeApi.putProperty).not.toHaveBeenCalled();
  });

  it("closing the panel on a duplicate name saves nothing", () => {
    const view = render(<PropertyEditor dbRef={DB_REF} propertyId={NOTES} />);
    fireEvent.change(screen.getByLabelText("Property name"), { target: { value: "Tag" } });

    view.unmount();
    expect(fakeApi.putProperty).not.toHaveBeenCalled();
  });

  it("styles the type-change confirm as app buttons", async () => {
    render(<PropertyEditor dbRef={DB_REF} propertyId={NOTES} />);

    fireEvent.click(screen.getByRole("button", { name: "Property type" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Number" }));

    expect(screen.getByRole("button", { name: "Change type" }).classList.contains("prop-editor__danger")).toBe(true);
    expect(screen.getByRole("button", { name: "Cancel" }).classList.contains("btn-ghost")).toBe(true);
  });
});

describe("AddPropertyButton", () => {
  it("shows the new column in every table view, not just the one it was added from", async () => {
    const first = databaseStore.getState().views[VIEW];
    if (first === undefined) throw new Error("no view");
    const other = "01900000-0000-7000-8000-0000000000ee" as typeof VIEW;
    Object.assign(databaseStore.getState().views, { [other]: { ...first, config: { ...first.config, id: other } } });
    const update = vi.spyOn(databaseActions, "updateView");
    vi.spyOn(databaseActions, "createProperty").mockResolvedValue(NOTES);
    render(<AddPropertyButton dbRef={DB_REF} />);

    fireEvent.click(screen.getByRole("button", { name: "+ Property" }));
    fireEvent.click(screen.getByRole("button", { name: "Text" }));

    await waitFor(() => expect(update.mock.calls.map(([id]) => id).sort()).toEqual([VIEW, other].sort()));
  });
});
