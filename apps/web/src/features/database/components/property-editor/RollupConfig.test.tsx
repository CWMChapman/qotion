// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { CollectionId, PropertyDef, PropertyId, ViewId } from "@tn/core/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../../test/dom.ts";
import { RollupPickers } from "./RollupConfig.tsx";

const id = (n: number) => `01950000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const [source, target] = [CollectionId.parse(id(1)), CollectionId.parse(id(2))];
const relation = PropertyDef.parse({ v: 1, id: id(3), name: "Projects", type: "relation", config: { targetCollectionId: target } });
const amount = PropertyDef.parse({ v: 1, id: id(4), name: "Amount", type: "number", config: { format: "number" } });
const defs: Record<string, PropertyDef[]> = {};

vi.mock("../../useStore.ts", () => ({ useDatabase: (select: (s: unknown) => unknown) => select({ properties: defs }) }));
vi.mock("../../store.ts", () => ({
  databaseActions: { loadCollection: vi.fn() },
  databaseSelectors: { properties: (_s: unknown, c: string) => defs[c] ?? [], status: () => "ready" },
}));

setupDom();

const dbRef = { collectionId: source, viewId: ViewId.parse(id(9)) };
const pick = (picker: string, choice: string) => {
  fireEvent.click(screen.getByRole("button", { name: picker }));
  fireEvent.click(screen.getByRole("menuitem", { name: choice }));
};

describe("RollupPickers", () => {
  beforeEach(() => {
    defs[source] = [relation];
    defs[target] = [amount];
  });

  it("asks for a relation first", () => {
    defs[source] = [];
    render(<RollupPickers dbRef={dbRef} onComplete={vi.fn()} />);
    expect(screen.getByText("Add a relation first")).toBeTruthy();
  });

  it("completes only once relation, property and calculation are all picked", () => {
    const onComplete = vi.fn();
    render(<RollupPickers dbRef={dbRef} onComplete={onComplete} />);
    pick("Relation", "Projects");
    pick("Rollup property", "Amount");
    expect(onComplete).not.toHaveBeenCalled();
    pick("Calculate", "Sum");
    expect(onComplete).toHaveBeenCalledExactlyOnceWith({ rollupVersion: 1, relationPropertyId: relation.id, targetPropertyId: PropertyId.parse(id(4)), function: "sum" });
  });

  it("keeps the stored number format when the calculation changes", () => {
    const onComplete = vi.fn();
    const initial = { rollupVersion: 1 as const, relationPropertyId: relation.id, targetPropertyId: PropertyId.parse(id(4)), function: "sum" as const, numberFormat: "percent" as const };
    render(<RollupPickers dbRef={dbRef} initial={initial} onComplete={onComplete} />);
    pick("Calculate", "Average");
    expect(onComplete).toHaveBeenCalledExactlyOnceWith({ ...initial, function: "average" });
  });
});
