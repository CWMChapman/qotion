// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type CollectionBundle, CollectionBundle as BundleSchema, type CollectionId, type PropertyId, Row, type RowId, type UserId, type ViewId, type WorkspaceId } from "@tn/core/contracts";
import { setupDom } from "../../../../test/dom.ts";
import { undoStack } from "../../../../common/undo/index.ts";
import { databaseActions, databaseSelectors, databaseStore } from "../../store.ts";
import { ViewBody } from "../view-body/ViewBody.tsx";

// The store is the real one; only its HTTP api is replaced by a fake that answers from memory.
const fake = vi.hoisted(() => ({ fetchBundle: vi.fn(), fetchAllRows: vi.fn(), patchRow: vi.fn(), moveRow: vi.fn(), putView: vi.fn() }));
vi.mock("../../store.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../store.ts")>();
  const store = actual.createDatabaseStore({ api: fake as never, accountIndex: () => 0, newId: () => "cmid-board" });
  return { ...actual, databaseStore: store, databaseActions: store.actions };
});

// The headings currently stuck to the top bar.
const stuck = vi.hoisted(() => new Set<HTMLElement>());
vi.mock("../table/useStickyHeader.ts", () => ({
  stickHeader: (el: HTMLElement) => {
    stuck.add(el);
    return () => stuck.delete(el);
  },
}));

setupDom();

const uid = (n: number): string => `01950000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const WS = uid(1) as WorkspaceId;
const USER = uid(2) as UserId;
const TEAM = uid(4);
const C = uid(10) as CollectionId;
const TITLE = uid(20) as PropertyId;
const TAG = uid(21) as PropertyId;
const OTODO = uid(30);
const ODONE = uid(31);
const V = uid(40) as ViewId;
const R1 = uid(50) as RowId;
const R2 = uid(51) as RowId;
const AT = "2026-12-09T10:00:00.000Z";

const bundle = (): CollectionBundle =>
  BundleSchema.parse({
    collection: { id: C, workspaceId: WS, teamId: TEAM, title: "Tasks", description: "", isInline: false, parentPageId: null, version: 1, createdAt: AT, updatedAt: AT },
    properties: [
      { collectionId: C, def: { v: 1, id: TITLE, name: "Name", type: "title", config: {} }, position: "a0", version: 1 },
      {
        collectionId: C,
        def: {
          v: 1,
          id: TAG,
          name: "Tag",
          type: "select",
          config: { options: [{ id: OTODO, name: "Todo", color: "blue" }, { id: ODONE, name: "Done", color: "green" }] },
        },
        position: "a1",
        version: 1,
      },
    ],
    views: [
      {
        collectionId: C,
        hostPageId: null,
        config: {
          v: 1,
          id: V,
          name: "Board",
          type: "board",
          visible: [TITLE, TAG],
          widths: {},
          sorts: [],
          quickFilters: [],
          group: { propertyId: TAG, hideEmpty: false, sort: "ascending" },
        },
        position: "a0",
        version: 1,
      },
    ],
  });

const alpha = (tag: string | null, version: number): Row =>
  Row.parse({
    id: R1,
    collectionId: C,
    title: "Alpha",
    props: { [TITLE]: [{ text: "Alpha" }], ...(tag === null ? {} : { [TAG]: tag }) },
    position: "a0",
    version,
    createdAt: AT,
    createdBy: USER,
    updatedAt: AT,
    updatedBy: USER,
  });

describe("BoardView", () => {
  beforeEach(async () => {
    fake.fetchBundle.mockResolvedValue(bundle());
    fake.fetchAllRows.mockResolvedValue({ rows: [alpha(OTODO, 3)], truncated: false });
    fake.patchRow.mockResolvedValue({ row: alpha(ODONE, 4), version: 4, overwrote: [] });
    await databaseActions.bind({ userId: USER, workspaceId: WS });
    await databaseActions.loadCollection(C, { viewId: V });
    fake.patchRow.mockClear();
    fake.moveRow.mockReset().mockResolvedValue({ row: alpha(OTODO, 4), version: 4, overwrote: [] });
    fake.putView.mockReset().mockImplementation((_w, _id, body: { config: unknown }) => Promise.resolve({ view: { ...bundle().views[0]!, config: body.config, version: 2 } }));
  });

  const beta = (tag: string): Row => ({ ...alpha(tag, 3), id: R2, title: "Beta", props: { [TITLE]: [{ text: "Beta" }], [TAG]: tag }, position: "a1" });
  const load = async (change: Record<string, unknown> = {}, rows: Row[] = [alpha(OTODO, 6), beta(OTODO)]) => {
    const data = bundle();
    data.views[0]!.config = { ...data.views[0]!.config, ...change };
    data.views[0]!.version = 1;
    fake.fetchBundle.mockResolvedValue(data);
    fake.fetchAllRows.mockResolvedValue({ rows, truncated: false });
    await databaseActions.loadCollection(C, { viewId: V });
    return render(<ViewBody dbRef={{ collectionId: C, viewId: V }} onOpen={() => undefined} />);
  };
  const cardOf = (title: string) => screen.getByText(title).closest<HTMLElement>(".b-card")!;
  const columnOf = (name: string) => screen.getByText(name, { selector: ".b-head *" }).closest<HTMLElement>(".b-col")!;
  /** jsdom has no layout, so a drop at y 0 lands after the last card. */
  const dragOnto = (title: string, column: HTMLElement) => {
    fireEvent.dragStart(cardOf(title), { dataTransfer: { setData: vi.fn(), effectAllowed: "" } });
    fireEvent.drop(column, { dataTransfer: { dropEffect: "" } });
  };

  it("a reorder within a column sends a move after the card above", async () => {
    await load();
    dragOnto("Alpha", columnOf("Todo"));

    expect(fake.moveRow).toHaveBeenCalledWith(expect.anything(), R1, { move: { afterRowId: R2, beforeRowId: null } });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a sorted view asks before reordering; Remove clears the sort and moves, Don't remove does nothing", async () => {
    await load({ sorts: [{ propertyId: TITLE, direction: "ascending" }] });
    dragOnto("Alpha", columnOf("Todo"));
    expect(screen.getByText("This view is sorted by Name. Manual ordering needs no sort.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Don't remove" }));
    expect(fake.moveRow).not.toHaveBeenCalled();

    dragOnto("Alpha", columnOf("Todo"));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Remove" })));

    expect(fake.moveRow).toHaveBeenCalledWith(expect.anything(), R1, { move: { afterRowId: R2, beforeRowId: null } });
    expect(databaseSelectors.view(databaseStore.getState(), V)?.config.sorts).toEqual([]);
  });

  it("one undo brings the sorting back when the move pushes none or is refused", async () => {
    const sorts = [{ propertyId: TITLE, direction: "ascending" as const }];
    const refused = () => Promise.reject(new Error("no"));
    // Sorted, Alpha shows above Beta: the drop asks for "after Beta", where Alpha already is by hand in the first case.
    for (const [positions, send] of [[["a1", "a0"], undefined], [["a0", "a1"], refused]] as const) {
      undoStack.clear();
      fake.moveRow.mockReset();
      if (send !== undefined) fake.moveRow.mockImplementation(send);
      const view = await load({ sorts }, [{ ...alpha(OTODO, 10), position: positions[0] }, { ...beta(OTODO), position: positions[1] }]);
      dragOnto("Alpha", columnOf("Todo"));
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Remove" })));
      expect(fake.moveRow).toHaveBeenCalledTimes(send === undefined ? 0 : 1);

      await act(async () => void (await undoStack.undoLast()));

      expect(databaseSelectors.view(databaseStore.getState(), V)?.config.sorts).toEqual(sorts);
      expect(undoStack.undoLast()).toBeNull();
      view.unmount();
    }
  });

  it("a finger that lifts a card and lets go without moving opens its actions, not before", async () => {
    await load();
    vi.useFakeTimers();
    try {
      fireEvent.pointerDown(cardOf("Alpha"), { pointerType: "touch", clientX: 10, clientY: 10 });
      act(() => vi.advanceTimersByTime(2000));
      expect(screen.queryByRole("menu")).toBeNull();
      expect(document.querySelector(".b-ghost")).not.toBeNull();
      act(() => void fireEvent.pointerUp(window, { pointerType: "touch", clientX: 10, clientY: 10 }));
    } finally {
      vi.useRealTimers();
    }

    expect(screen.getByRole("menu")).toBeTruthy();
  });

  it("a sorted view moves a card across columns by its value only", async () => {
    await load({ sorts: [{ propertyId: TITLE, direction: "ascending" }] }, [alpha(OTODO, 7), beta(ODONE)]);
    dragOnto("Alpha", columnOf("Done"));

    expect(fake.moveRow).not.toHaveBeenCalled();
    expect(fake.patchRow).toHaveBeenCalledWith(expect.anything(), R1, expect.objectContaining({ props: { [TAG]: ODONE } }));
  });

  it("draws the page preview and the column colours a view asks for", async () => {
    const preview = { v: 1 as const, kind: "text" as const, lines: [{ type: "todo" as const, text: "Ship it", checked: true }, { type: "bullet" as const, text: "Then rest" }] };
    const { container } = await load({ cardPreview: { type: "page_content" }, colorColumns: true, cardSize: "small" }, [{ ...alpha(OTODO, 8), preview }]);

    expect(within(cardOf("Alpha")).getByText("Ship it")).toBeTruthy();
    expect(within(cardOf("Alpha")).getByRole("img", { name: "Done" })).toBeTruthy();
    expect(container.querySelector(".board")?.className).toBe("board size-small colored");
  });

  it("draws the page cover only for a Page cover preview, and nothing for a card without one", async () => {
    const preview = { v: 1 as const, kind: "text" as const, lines: [{ type: "text" as const, text: "Body line" }] };
    const cover = { v: 1 as const, kind: "gallery" as const, id: "blue" };
    await load({ cardPreview: { type: "page_cover" }, cardSize: "large" }, [{ ...alpha(OTODO, 11), preview, cover }, { ...beta(OTODO), preview }]);

    expect(document.querySelector('.size-large .b-preview--cover [data-cover="blue"]')).toBeTruthy();
    expect(cardOf("Beta").querySelector(".b-preview")).toBeNull();
    expect(screen.queryByText("Body line")).toBeNull();
  });

  it("a Page content image whose file is missing draws the neutral gray, not a broken image", async () => {
    await load({ cardPreview: { type: "page_content" } }, [{ ...alpha(OTODO, 11), preview: { v: 1 as const, kind: "image" as const, fileId: uid(90) as never } }]);
    fireEvent.error(document.querySelector(".b-preview img")!);
    expect(document.querySelector(".b-preview img")).toBeNull();
    expect(document.querySelector(".b-preview .cover-image--missing")).toBeTruthy();
  });

  it("a Page content preview ignores the row's cover", async () => {
    const cover = { v: 1 as const, kind: "gallery" as const, id: "blue" };
    await load({ cardPreview: { type: "page_content" } }, [{ ...alpha(OTODO, 12), cover }]);

    expect(cardOf("Alpha").querySelector("[data-cover]")).toBeNull();
  });

  it("a finger lifts a card after a long press and drops it in the column under it", async () => {
    await load({}, [alpha(OTODO, 9), beta(ODONE)]);
    const done = columnOf("Done");
    document.elementFromPoint = () => done;
    vi.useFakeTimers();
    try {
      fireEvent.pointerDown(cardOf("Alpha"), { pointerType: "touch", clientX: 10, clientY: 10 });
      act(() => vi.advanceTimersByTime(400));
      fireEvent.pointerMove(window, { pointerType: "touch", clientX: 300, clientY: 90 });
      fireEvent.pointerUp(window, { pointerType: "touch", clientX: 300, clientY: 90 });
    } finally {
      vi.useRealTimers();
    }

    expect(fake.moveRow).toHaveBeenCalledWith(expect.anything(), R1, { props: { [TAG]: ODONE }, move: { afterRowId: R2, beforeRowId: null } });
    expect(document.querySelector(".b-ghost")).toBeNull();
  });

  it("a card with an empty title reads Untitled", async () => {
    fake.fetchAllRows.mockResolvedValue({ rows: [{ ...alpha(OTODO, 5), title: "", props: { [TAG]: OTODO } }], truncated: false });
    await databaseActions.loadCollection(C, { viewId: V });
    render(<ViewBody dbRef={{ collectionId: C, viewId: V }} onOpen={() => undefined} />);

    expect(screen.getByText("Untitled").classList.contains("placeholder")).toBe(true);
  });

  it("dragging a card onto the Done column patches its tag to the Done option", () => {
    render(<ViewBody dbRef={{ collectionId: C, viewId: V }} onOpen={() => undefined} />);
    const card = screen.getByText("Alpha").closest(".b-card");
    const doneColumn = screen.getByText("Done").closest(".b-col");
    if (card === null || doneColumn === null) throw new Error("board columns not rendered");

    fireEvent.dragStart(card, { dataTransfer: { setData: vi.fn(), effectAllowed: "" } });
    fireEvent.drop(doneColumn, { dataTransfer: { dropEffect: "" } });

    expect(fake.patchRow).toHaveBeenCalledTimes(1);
    expect(fake.patchRow).toHaveBeenCalledWith(expect.anything(), R1, expect.objectContaining({ props: { [TAG]: ODONE } }));
    expect(within(doneColumn as HTMLElement).getByText("Alpha")).toBeTruthy();
  });

  it("headings stick again after the board swaps to setup and back", async () => {
    const { container } = render(<ViewBody dbRef={{ collectionId: C, viewId: V }} onOpen={() => undefined} />);
    const heads = () => [...container.querySelectorAll<HTMLElement>(".b-head")];
    const asText = bundle();
    asText.properties[1]!.def = { v: 1, id: TAG, name: "Tag", type: "files", config: {} };

    fake.fetchBundle.mockResolvedValue(asText);
    await act(() => databaseActions.loadCollection(C, { viewId: V }));
    expect(heads()).toHaveLength(0);
    expect(stuck.size).toBe(0);

    fake.fetchBundle.mockResolvedValue(bundle());
    await act(() => databaseActions.loadCollection(C, { viewId: V }));
    expect(heads().length).toBeGreaterThan(0);
    expect([...stuck]).toEqual(heads());
  });

  it("a select with no options and no rows still gets one column with New page", async () => {
    const bare = bundle();
    bare.properties[1]!.def = { v: 1, id: TAG, name: "Tag", type: "select", config: { options: [] } };
    fake.fetchBundle.mockResolvedValue(bare);
    fake.fetchAllRows.mockResolvedValue({ rows: [], truncated: false });
    await databaseActions.loadCollection(C, { viewId: V });
    const { container } = render(<ViewBody dbRef={{ collectionId: C, viewId: V }} onOpen={() => undefined} />);

    const columns = container.querySelectorAll<HTMLElement>(".b-col");
    expect(columns).toHaveLength(1);
    expect(within(columns[0]!).getByText("No Tag")).toBeTruthy();
    expect(within(columns[0]!).getByRole("button", { name: "New page" })).toBeTruthy();
  });

  it("a board filtered to nothing says so, and Clear filters brings the card back", async () => {
    const filtered = bundle();
    filtered.views[0]!.config = {
      ...filtered.views[0]!.config,
      filter: { type: "group", operator: "and", filters: [{ type: "property", propertyId: TITLE, operator: "string_contains", value: { type: "exact", value: "zzz" } }] },
    };
    fake.fetchBundle.mockResolvedValue(filtered);
    await databaseActions.loadCollection(C, { viewId: V });
    render(<ViewBody dbRef={{ collectionId: C, viewId: V }} onOpen={() => undefined} />);
    expect(screen.getByText("No pages match the filters")).toBeTruthy();
    expect(screen.queryByText("Alpha")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));

    expect(screen.getByText("Alpha")).toBeTruthy();
    expect(screen.queryByText("No pages match the filters")).toBeNull();
  });
});
