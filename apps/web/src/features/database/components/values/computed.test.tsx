// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { CollectionBundle, UserId, parsePropertyDef } from "@tn/core/contracts";
import { schemaOf } from "@tn/core/domain";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../../test/dom.ts";
import { rememberMembers } from "../../../people/index.ts";
import { databaseActions, databaseSelectors, databaseStore } from "../../store.ts";
import { duplicateProperty, filterBy } from "../property-editor/propertyOps.ts";
import { PropertyEditor } from "../property-editor/PropertyEditor.tsx";
import { RuleRow } from "../toolbar/RuleRow.tsx";
import { BoundValue } from "./BoundValue.tsx";
import { COLLECTION, NOTES, ROW, USER, VIEW, WS, bundle, fakeApi, uid } from "./test-api.ts";

vi.mock("../../store.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../store.ts")>();
  const { fakeApi: api } = await import("./test-api.ts");
  const store = real.createDatabaseStore({ api, accountIndex: () => 0, newId: () => crypto.randomUUID() });
  return { ...real, databaseStore: store, databaseActions: store.actions };
});

vi.mock("../../../account/index.ts", () => {
  const state = {
    current: { index: 0, user: { userId: "01950000-0000-7000-8000-000000000002" } },
    workspace: { workspace: { id: "01950000-0000-7000-8000-000000000001" } },
  };
  return { accountStore: { getState: () => state }, useAccountStore: (select: (s: unknown) => unknown) => select(state) };
});

setupDom();

const DB_REF = { collectionId: COLLECTION, viewId: VIEW };
const OTHER = UserId.parse(uid(3));
const SCOPE = { account: 0, userId: USER, workspaceId: WS };

/** The fixture database with the text property turned into `type`. */
async function load(type: "created_time" | "created_by" | "last_edited_by"): Promise<void> {
  const base = bundle();
  vi.mocked(fakeApi.fetchBundle).mockResolvedValueOnce(
    CollectionBundle.parse({
      ...base,
      properties: base.properties.map((p) => (p.def.id === NOTES ? { ...p, def: { v: 1, id: NOTES, name: "Meta", type, config: {} } } : p)),
    }),
  );
  databaseActions.bind(null);
  databaseActions.bind({ userId: USER, workspaceId: WS });
  await databaseActions.loadCollection(COLLECTION);
}

beforeEach(() => {
  vi.clearAllMocks();
  rememberMembers(SCOPE, [
    { id: USER, name: "Ada Lovelace", image: null },
    { id: OTHER, name: "Grace Hopper", image: null },
  ]);
});

describe("created/edited values", () => {
  it("shows the creation time read-only: no editor opens", async () => {
    await load("created_time");
    render(<BoundValue dbRef={DB_REF} rowId={ROW} propertyId={NOTES} variant="cell" />);

    const value = screen.getByTitle("Set automatically");
    expect(value.textContent).toMatch(/December (9|10), 2026/);
    fireEvent.click(value);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(value.getAttribute("role")).toBeNull();
  });

  it.each(["cell", "card", "peek"] as const)("shows the creator as a person chip in the %s", async (variant) => {
    await load("created_by");
    render(<BoundValue dbRef={DB_REF} rowId={ROW} propertyId={NOTES} variant={variant} />);
    expect(screen.getByText("Ada Lovelace")).toBeTruthy();
    expect(screen.getByText("A")).toBeTruthy();
    expect(screen.getByTitle("Set automatically")).toBeTruthy();
  });

  it("offers Me and members for a person filter, and saves the pick", async () => {
    await load("last_edited_by");
    filterBy(DB_REF, databaseSelectors.properties(databaseStore.getState(), COLLECTION).find((d) => d.id === NOTES)!);
    const rule = () => {
      const filter = databaseSelectors.view(databaseStore.getState(), VIEW)?.config.filter;
      const first = filter?.filters[0];
      if (first?.type !== "property") throw new Error("no rule");
      return first;
    };
    expect(rule()).toEqual({ type: "property", propertyId: NOTES, operator: "person_is" });

    const defs = databaseSelectors.properties(databaseStore.getState(), COLLECTION).map((d) => parsePropertyDef(d));
    const view = render(<RuleRow rule={rule()} path={[0]} ctx={{ dbRef: DB_REF, schema: schemaOf(defs), editable: defs, canAddRule: true }} />);
    fireEvent.click(screen.getByRole("button", { name: "Person" }));
    expect(screen.getByRole("menuitem", { name: "Grace Hopper" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "Me" }));
    expect(rule().value).toEqual({ type: "me" });
    view.unmount();
  });

  it("duplicating a created-by property copies no values", async () => {
    await load("created_by");
    vi.mocked(fakeApi.createProperty).mockRejectedValueOnce(new Error("offline"));
    const def = databaseSelectors.properties(databaseStore.getState(), COLLECTION).find((d) => d.id === NOTES)!;
    await duplicateProperty(DB_REF, def);
    expect(fakeApi.patchRow).not.toHaveBeenCalled();
  });

  it("switching to Created time confirms that the row values are replaced", async () => {
    databaseActions.bind(null);
    databaseActions.bind({ userId: USER, workspaceId: WS });
    await databaseActions.loadCollection(COLLECTION);
    render(<PropertyEditor dbRef={DB_REF} propertyId={NOTES} />);
    fireEvent.click(screen.getByRole("button", { name: "Property type" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Created time" }));
    expect(screen.getByRole("alert").textContent).toContain("Values in 1 row will be replaced by the created time.");
    expect(fakeApi.putProperty).not.toHaveBeenCalled();
  });
});
