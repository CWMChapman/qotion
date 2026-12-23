// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CollectionBundle as BundleSchema, type CollectionId, type PropertyId, Row, type RowId, type UserId, type ViewId, type WorkspaceId } from "@tn/core/contracts";
import { setupDom } from "../../../../test/dom.ts";
import { undoStack } from "../../../../common/undo/index.ts";
import { databaseActions } from "../../store.ts";
import { ViewBody } from "../view-body/ViewBody.tsx";
import { planDrop } from "./useListDrag.ts";

// The store is the real one; only its HTTP api is replaced by a fake that answers from memory.
const fake = vi.hoisted(() => ({ fetchBundle: vi.fn(), fetchAllRows: vi.fn(), moveRow: vi.fn(), putView: vi.fn() }));
vi.mock("../../store.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../store.ts")>();
  const store = actual.createDatabaseStore({ api: fake as never, accountIndex: () => 0, newId: () => crypto.randomUUID() });
  return { ...actual, databaseStore: store, databaseActions: store.actions };
});

setupDom();

const uid = (n: number): string => `01950000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const WS = uid(1) as WorkspaceId;
const USER = uid(2) as UserId;
const C = uid(10) as CollectionId;
const TITLE = uid(20) as PropertyId;
const TAG = uid(21) as PropertyId;
const OTODO = uid(30);
const ODONE = uid(31);
const V = uid(40) as ViewId;
const R1 = uid(50) as RowId;
const R2 = uid(51) as RowId;
const R3 = uid(52) as RowId;
const AT = "2026-12-09T10:00:00.000Z";

const row = ([id, title, position, tag]: [RowId, string, string, string]): Row =>
  Row.parse({
    id,
    collectionId: C,
    title,
    props: { ...(title === "" ? {} : { [TITLE]: [{ text: title }] }), [TAG]: tag },
    position,
    version: 1,
    createdAt: AT,
    createdBy: USER,
    updatedAt: AT,
    updatedBy: USER,
  });

async function open(config: Record<string, unknown> = {}) {
  fake.fetchBundle.mockResolvedValue(
    BundleSchema.parse({
      collection: { id: C, workspaceId: WS, teamId: uid(4), title: "Tasks", description: "", isInline: false, parentPageId: null, version: 1, createdAt: AT, updatedAt: AT },
      properties: [
        { collectionId: C, def: { v: 1, id: TITLE, name: "Name", type: "title", config: {} }, position: "a0", version: 1 },
        {
          collectionId: C,
          def: { v: 1, id: TAG, name: "Tag", type: "select", config: { options: [{ id: OTODO, name: "Todo", color: "blue" }, { id: ODONE, name: "Done", color: "green" }] } },
          position: "a1",
          version: 1,
        },
      ],
      views: [
        {
          collectionId: C,
          hostPageId: null,
          config: { v: 1, id: V, name: "List", type: "list", visible: [TITLE, TAG], widths: {}, sorts: [], quickFilters: [], ...config },
          position: "a0",
          version: 1,
        },
      ],
    }),
  );
  await databaseActions.loadCollection(C, { viewId: V });
  const onOpen = vi.fn();
  const view = render(<ViewBody dbRef={{ collectionId: C, viewId: V }} onOpen={onOpen} />);
  return { ...view, onOpen };
}

const item = (container: HTMLElement, id: RowId) => container.querySelector<HTMLElement>(`[data-list-row="${id}"]`)!;
const transfer = () => ({ setData: vi.fn(), effectAllowed: "", setDragImage: vi.fn() });
const drag = (from: HTMLElement, to: Element) => {
  fireEvent.dragStart(within(from).getByRole("button", { name: "Row actions" }), { dataTransfer: transfer() });
  fireEvent.dragOver(to, { dataTransfer: transfer() });
  fireEvent.drop(to, { dataTransfer: transfer() });
};

describe("ListView", () => {
  beforeEach(async () => {
    fake.fetchAllRows.mockResolvedValue({ rows: [row([R1, "Alpha", "a0", OTODO]), row([R2, "", "a1", OTODO]), row([R3, "Gamma", "a2", ODONE])], truncated: false });
    undoStack.clear();
    fake.moveRow.mockReset().mockReturnValue(new Promise(() => undefined));
    fake.putView.mockReset().mockReturnValue(new Promise(() => undefined));
    await databaseActions.bind(null);
    await databaseActions.bind({ userId: USER, workspaceId: WS });
  });

  it("shows one line per row with title and values, and opens the row on click or Enter", async () => {
    const { container, onOpen } = await open();

    expect(item(container, R1).textContent).toContain("Alpha");
    expect(item(container, R1).textContent).toContain("Todo");
    expect(item(container, R2).textContent).toContain("Untitled");
    expect(screen.getByRole("button", { name: "New page" })).toBeTruthy();
    expect(container.querySelector(".list-count")?.textContent).toBe("Count 3");
    fireEvent.click(screen.getByText("Alpha"));
    fireEvent.keyDown(item(container, R3).querySelector(".list-row")!, { key: "Enter" });
    expect(onOpen.mock.calls).toEqual([[R1], [R3]]);
  });

  it("dragging by the handle moves the row between its new neighbours", async () => {
    const { container } = await open();

    drag(item(container, R3), item(container, R1));

    expect(fake.moveRow).toHaveBeenCalledWith(expect.anything(), R3, { move: { afterRowId: null, beforeRowId: R1 } });
  });

  it("draws no insertion line where a drop would not move the row", async () => {
    const { container } = await open();
    const marked = () => [...container.querySelectorAll(".drop-before, .drop-after")].map((el) => el.getAttribute("data-list-row"));
    fireEvent.dragStart(within(item(container, R2)).getByRole("button", { name: "Row actions" }), { dataTransfer: transfer() });

    // jsdom has no layout, so a hovered row means the gap above it.
    fireEvent.dragOver(item(container, R1), { dataTransfer: transfer() });
    expect(marked()).toEqual([R1]);
    fireEvent.dragOver(item(container, R2), { dataTransfer: transfer() });
    expect(marked()).toEqual([]);
    fireEvent.dragOver(item(container, R3), { dataTransfer: transfer() });
    expect(marked()).toEqual([]);
  });

  it("one undo brings the sorting back, also when the manual order already matches the drop", async () => {
    const { container } = await open({ sorts: [{ propertyId: TITLE, direction: "ascending" }] });
    const order = () => [...container.querySelectorAll("[data-list-row]")].map((el) => el.getAttribute("data-list-row"));
    const sortCount = () => (fake.putView.mock.lastCall?.[2] as { config: { sorts: unknown[] } }).config.sorts.length;
    const removeSortBy = async (from: RowId, to: Element) => {
      drag(item(container, from), to);
      fireEvent.click(screen.getByRole("button", { name: "Remove" }));
      await vi.waitFor(() => expect(sortCount()).toBe(0));
    };

    // Sorted: Alpha, Gamma, untitled. Gamma to the end is where it already is in the manual order.
    expect(order()).toEqual([R1, R3, R2]);
    await removeSortBy(R3, container.querySelector("[data-list-group]")!);
    expect(fake.moveRow).not.toHaveBeenCalled();
    expect(order()).toEqual([R1, R2, R3]);
    const undone = undoStack.undoLast();
    expect(undone).not.toBeNull();
    await undone;
    expect(order()).toEqual([R1, R3, R2]);
    expect(undoStack.undoLast()).toBeNull();
  });

  it("a grouped list sets the group's value on a cross-group drop, without a position when sorted", async () => {
    const { container } = await open({
      group: { propertyId: TAG, hideEmpty: false, sort: "manual" },
      sorts: [{ propertyId: TITLE, direction: "ascending" }],
    });
    const done = container.querySelector(`[data-list-group="${ODONE}"] [data-list-head]`)!;

    drag(item(container, R1), done);

    expect(fake.moveRow).toHaveBeenCalledWith(expect.anything(), R1, { props: { [TAG]: ODONE } });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a reorder in a sorted view asks to remove the sorting first", async () => {
    const { container } = await open({ sorts: [{ propertyId: TITLE, direction: "ascending" }] });
    const order = () => [...container.querySelectorAll<HTMLElement>("[data-list-row]")].map((el) => el.dataset["listRow"]);
    const first = order()[0] as RowId;
    const last = order()[2] as RowId;

    drag(item(container, last), item(container, first));
    expect(screen.getByRole("dialog").textContent).toContain("This view is sorted by Name.");
    fireEvent.click(screen.getByRole("button", { name: "Don't remove" }));
    expect(fake.moveRow).not.toHaveBeenCalled();

    drag(item(container, last), item(container, first));
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(fake.moveRow).toHaveBeenCalledWith(expect.anything(), last, { move: { afterRowId: null, beforeRowId: first } });
    await vi.waitFor(() => expect(fake.putView).toHaveBeenCalledWith(expect.anything(), V, expect.objectContaining({ config: expect.objectContaining({ sorts: [] }) })));
    // One undo step for the removed sort and the move together.
    void undoStack.undoLast();
    expect(undoStack.undoLast()).toBeNull();
  });
});

describe("planDrop", () => {
  const lists = [{ key: "", ids: [R1, R2, R3] }];

  it("sends nothing for a row dropped into its own gap", () => {
    expect(planDrop(lists, R2, { key: "", index: 1 })).toBeNull();
    expect(planDrop(lists, R2, { key: "", index: 2 })).toBeNull();
  });

  it("names the neighbours of the gap without the dragged row", () => {
    expect(planDrop(lists, R1, { key: "", index: 2 })).toMatchObject({ sameGroup: true, afterRowId: R2, beforeRowId: R3 });
    expect(planDrop(lists, R1, { key: "", index: 3 })).toMatchObject({ afterRowId: R3, beforeRowId: null });
  });
});
