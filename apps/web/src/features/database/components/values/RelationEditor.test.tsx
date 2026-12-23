// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { CollectionId, PropertyId, RowId, type PropertyDefParsed } from "@tn/core/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../../test/dom.ts";
import { clearRelated, rememberRelated } from "../../relatedRefs.ts";
import { RelationEditor } from "./RelationEditor.tsx";

const rows = vi.hoisted(() => ({ ids: ["01950000-0000-7000-8000-000000000001", "01950000-0000-7000-8000-000000000002"] }));
const collectionId = CollectionId.parse("01950000-0000-7000-8000-000000000009");
const [one, two] = [RowId.parse(rows.ids[0]), RowId.parse(rows.ids[1])];
const hidden = RowId.parse("01950000-0000-7000-8000-000000000003");

const search = vi.hoisted(() => ({ forbidden: false }));

vi.mock("../../relationApi.ts", () => ({
  isNoAccess: () => search.forbidden,
  fetchRowRefs: async () => {
    if (search.forbidden) throw new Error("NOT_FOUND");
    const { rememberRelated: remember } = await import("../../relatedRefs.ts");
    const found = rows.ids.map((id, i) => ({ id, collectionId: "01950000-0000-7000-8000-000000000009", title: `Page ${i + 1}` }));
    remember(found as never);
    return found;
  },
}));

setupDom();

beforeEach(() => {
  clearRelated();
  rememberRelated([{ id: one, collectionId, title: "Page 1" }]);
});

function open(value: unknown, limit: "one" | "no_limit" = "no_limit") {
  const def: Extract<PropertyDefParsed, { type: "relation" }> = { v: 1, id: PropertyId.parse(hidden), name: "Linked", type: "relation", config: { targetCollectionId: collectionId, limit, pair: null } };
  const onChange = vi.fn();
  render(<RelationEditor def={def} value={value} anchor={document.body} onChange={onChange} onClose={vi.fn()} />);
  return onChange;
}

describe("RelationEditor", () => {
  it("links a found page, and unlinking keeps one the user cannot see", async () => {
    const onChange = open([one, hidden]);
    expect(screen.getByText("1 page you can't access")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: /Page 2/ }));
    expect(onChange).toHaveBeenLastCalledWith([one, hidden, two]);
    fireEvent.click(screen.getByRole("button", { name: "Remove Page 1" }));
    expect(onChange).toHaveBeenLastCalledWith([hidden]);
  });

  it("says the database is closed to the user, not that they are offline", async () => {
    search.forbidden = true;
    open([]);
    expect(await screen.findByText("You can't access the linked database")).toBeTruthy();
    expect(screen.queryByText("Search needs a connection")).toBeNull();
    search.forbidden = false;
  });

  it("replaces the page when limited to one", async () => {
    const onChange = open([one], "one");
    fireEvent.click(await screen.findByRole("button", { name: /Page 2/ }));
    expect(onChange).toHaveBeenLastCalledWith([two]);
  });
});
