// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CollectionBundle, DbEvent, type OptionId, type PropertyValue } from "@tn/core/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../../test/dom.ts";
import { databaseSelectors } from "../../selectors.ts";
import { databaseActions, databaseStore } from "../../store.ts";
import { AT, CALC, COLLECTION, NOTES, OPT_A, ROW, TAG, TITLE, USER, VIEW, WS, bundle, fakeApi, putPropertyResult, rowOf } from "./test-api.ts";
import { BoundValue } from "./BoundValue.tsx";

// The store singleton is bound to the fake api, so the real store, reducers and optimistic writes run under test.
vi.mock("../../store.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../store.ts")>();
  const { fakeApi: api } = await import("./test-api.ts");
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

describe("BoundValue", () => {
  it("editing a text cell saves once through patchRow", async () => {
    render(<BoundValue dbRef={DB_REF} rowId={ROW} propertyId={NOTES} variant="cell" />);

    fireEvent.click(screen.getByText("Old"));
    const box = screen.getByRole("textbox");
    fireEvent.change(box, { target: { value: "New" } });
    fireEvent.keyDown(box, { key: "Enter" });

    await waitFor(() => expect(fakeApi.patchRow).toHaveBeenCalledTimes(1));
    const patch = vi.mocked(fakeApi.patchRow).mock.calls[0]?.[2];
    expect(patch?.props).toEqual({ [NOTES]: [{ text: "New" }] });
    expect(patch?.ifMatch).toBe(3);
  });

  it("a card value is display only: no editor opens and the click reaches the card", () => {
    const onCardClick = vi.fn();
    render(
      <div onClick={onCardClick}>
        <BoundValue dbRef={DB_REF} rowId={ROW} propertyId={TAG} variant="card" />
      </div>,
    );

    fireEvent.click(screen.getByText("A"));

    expect(screen.queryByRole("textbox")).toBeNull();
    expect(onCardClick).toHaveBeenCalledTimes(1);
  });

  it("a newer edit from another client updates the shown value while the editor is closed", async () => {
    render(<BoundValue dbRef={DB_REF} rowId={ROW} propertyId={NOTES} variant="cell" />);
    expect(screen.getByText("Old")).toBeTruthy();

    const event = DbEvent.parse({
      type: "event",
      event: "row.updated",
      seq: 9,
      prev: 8,
      at: AT,
      workspaceId: WS,
      teamId: "01950000-0000-7000-8000-000000000004",
      actor: { kind: "user", id: "01950000-0000-7000-8000-000000000099" },
      collectionId: COLLECTION,
      rowId: ROW,
      version: 5,
      changedIds: [NOTES],
      changed: { [NOTES]: [{ text: "From another editor" }] satisfies PropertyValue },
    });
    act(() => databaseActions.applyEvent(event));

    expect(await screen.findByText("From another editor")).toBeTruthy();
    expect(screen.queryByText("Old")).toBeNull();
  });

  it("Create option saves the option on the property before the row takes it", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.mocked(fakeApi.putProperty).mockImplementationOnce(async (_w, id, input) => {
      await gate;
      return putPropertyResult(id, input);
    });
    render(<BoundValue dbRef={DB_REF} rowId={ROW} propertyId={TAG} variant="cell" />);

    fireEvent.click(screen.getByText("A"));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Urgent" } });
    fireEvent.click(screen.getByRole("button", { name: 'Create option "Urgent"' }));

    await waitFor(() => expect(fakeApi.putProperty).toHaveBeenCalledTimes(1));
    const saved = vi.mocked(fakeApi.putProperty).mock.calls[0]?.[2].doc.config;
    expect(JSON.stringify(saved)).toContain('"name":"Urgent"');
    expect(fakeApi.patchRow).not.toHaveBeenCalled();

    release();
    await waitFor(() => expect(fakeApi.patchRow).toHaveBeenCalledTimes(1));
    const picked = vi.mocked(fakeApi.patchRow).mock.calls[0]?.[2].props[TAG] as OptionId | undefined;
    expect(picked).toBeDefined();
    expect(picked).not.toBe(OPT_A);
  });

  it.each(["cell", "card"] as const)("computes a formula for the %s of a row the view filters out", async (variant) => {
    const base = bundle();
    vi.mocked(fakeApi.fetchBundle).mockResolvedValueOnce(
      CollectionBundle.parse({
        ...base,
        properties: base.properties.map((p) => {
          if (p.def.id === NOTES) return { ...p, def: { v: 1, id: NOTES, name: "N", type: "number", config: {} } };
          if (p.def.id === CALC) return { ...p, def: { ...p.def, config: { formulaVersion: 1, expression: `prop("${NOTES}") * 2` } } };
          return p;
        }),
        views: base.views.map((v) => ({
          ...v,
          config: { ...v.config, filter: { type: "group", operator: "and", filters: [{ type: "property", propertyId: NOTES, operator: "number_greater_than", value: { type: "exact", value: 100 } }] } },
        })),
      }),
    );
    vi.mocked(fakeApi.fetchAllRows).mockResolvedValueOnce({ rows: [rowOf({ [TITLE]: [{ text: "Alpha" }], [NOTES]: 21 })], truncated: false });
    databaseActions.bind(null);
    databaseActions.bind({ userId: USER, workspaceId: WS });
    await databaseActions.loadCollection(COLLECTION);
    expect(databaseSelectors.viewRows(databaseStore.getState(), DB_REF, { now: new Date(), zone: "UTC", weekStart: 0 })).toEqual([]);

    render(<BoundValue dbRef={DB_REF} rowId={ROW} propertyId={CALC} variant={variant} />);
    expect(screen.getByText("42")).toBeTruthy();
  });
});
