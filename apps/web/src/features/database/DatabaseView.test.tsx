// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Collection, CollectionBundle, CollectionId, Property, PropertyId, Row, RowId, UserId, View, ViewId, WorkspaceId, TeamId, OptionId } from "@tn/core/contracts";
import { ApiError } from "../../common/api/index.ts";
import { OFFLINE_NOT_CACHED, OfflineError } from "../../common/offline/errors.ts";
import { setupDom } from "../../test/dom.ts";
import { toastStore } from "../../common/ui/index.ts";
import { accountStore } from "../account/index.ts";
import { databaseApi } from "./api.ts";
import { DatabaseView } from "./DatabaseView.tsx";
import { databaseActions, databaseStore } from "./store.ts";

setupDom();

// The HTTP edge is the only fake: every read goes to `route.get`. The store, selectors and components run for real.
const route = vi.hoisted(() => ({ get: (path: string): Promise<unknown> => Promise.reject(new Error(`no route for ${path}`)) }));
vi.mock("../../common/api/index.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../common/api/index.ts")>();
  const handle = { client: { get: (path: string) => route.get(path) }, gateway: {}, accounts: { indexFor: () => 0 } };
  return { ...actual, api: () => handle as never };
});

const uid = (n: number): string => `01950000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const USER = uid(1) as UserId;
const TEAM = uid(2) as TeamId;
const COLLECTION = uid(3) as CollectionId;
const TITLE = uid(4) as PropertyId;
const STATUS = uid(5) as PropertyId;
const TODO = uid(6) as OptionId;
const DONE = uid(7) as OptionId;
const BOARD = uid(8) as ViewId;
const ROW = uid(9) as RowId;
const AT = "2026-12-09T10:00:00.000Z";

const collection: Collection = {
  id: COLLECTION,
  workspaceId: uid(10) as WorkspaceId,
  teamId: TEAM,
  title: "Tasks",
  description: "",
  isInline: false,
  parentPageId: null,
  version: 1,
  createdAt: AT,
  updatedAt: AT,
};

const properties: Property[] = [
  { collectionId: COLLECTION, def: { v: 1, id: TITLE, name: "Name", type: "title", config: {} }, position: "a0", version: 1 },
  {
    collectionId: COLLECTION,
    def: {
      v: 1,
      id: STATUS,
      name: "Status",
      type: "select",
      config: {
        options: [
          { id: TODO, name: "Todo", color: "gray" },
          { id: DONE, name: "Done", color: "green" },
        ],
      },
    },
    position: "a1",
    version: 1,
  },
];

const board: View = {
  collectionId: COLLECTION,
  hostPageId: null,
  position: "a0",
  version: 1,
  config: {
    v: 1,
    id: BOARD,
    name: "Board",
    type: "board",
    visible: [TITLE, STATUS],
    widths: {},
    sorts: [],
    quickFilters: [],
    group: { propertyId: STATUS, hideEmpty: false, sort: "manual" },
  },
};

const row: Row = {
  id: ROW,
  collectionId: COLLECTION,
  title: "Ship the release",
  props: { [STATUS]: DONE },
  position: "a0",
  version: 1,
  createdAt: AT,
  createdBy: USER,
  updatedAt: AT,
  updatedBy: USER,
};

const bundle: CollectionBundle = { collection, properties, views: [board] };

/** Each test binds the store to its own workspace, which clears whatever the previous test loaded. */
function bindWorkspace(n: number): void {
  databaseActions.bind({ userId: USER, workspaceId: uid(20 + n) as WorkspaceId });
}

const noop = (): void => undefined;

// One stable object: useSyncExternalStore loops on a new snapshot per read.
const account = { current: { index: 0 }, workspace: { workspace: { slug: "acme" } } } as never;

describe("DatabaseView", () => {
  beforeAll(() => {
    // jsdom has no layout; the view tabs measure themselves with ResizeObserver, so give it a no-op.
    class NoopResizeObserver {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  });
  beforeEach(() => {
    route.get = (path) => Promise.reject(new Error(`no route for ${path}`));
  });

  it("says the database is unavailable when the server answers 404", async () => {
    bindWorkspace(1);
    route.get = () => Promise.reject(new ApiError("NOT_FOUND", "collection not found", { status: 404 }));
    render(<DatabaseView collectionId={COLLECTION} onSelectView={noop} onOpen={noop} />);
    expect(await screen.findByText("No access or deleted")).toBeTruthy();
  });

  it("renders a ready board view with its group headers", async () => {
    bindWorkspace(2);
    route.get = (path) => Promise.resolve(path.includes("/rows") ? { rows: [row], nextCursor: null, truncated: false } : bundle);
    render(<DatabaseView collectionId={COLLECTION} onSelectView={noop} onOpen={noop} />);
    expect((await screen.findAllByText("Todo")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Done").length).toBeGreaterThan(0);
    expect(screen.queryByText("No access or deleted")).toBeNull();
  });

  it("offers a reader no New button and no templates caret", async () => {
    bindWorkspace(7);
    route.get = (path) => Promise.resolve(path.includes("/rows") ? { rows: [row], nextCursor: null, truncated: false } : bundle);
    render(<DatabaseView collectionId={COLLECTION} readOnly onSelectView={noop} onOpen={noop} />);
    expect(await screen.findByRole("button", { name: "Filter" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "New" })).toBeNull();
    expect(screen.queryByRole("button", { name: "New page options" })).toBeNull();
  });

  it("renders NeedsConnection when offline and not cached", async () => {
    bindWorkspace(3);
    route.get = () => Promise.reject(new OfflineError(OFFLINE_NOT_CACHED));
    render(<DatabaseView collectionId={COLLECTION} onSelectView={noop} onOpen={noop} />);
    expect(await screen.findByText("This page needs a connection")).toBeTruthy();
  });

  it("shows the host's page actions and icon in place of the database menu", async () => {
    bindWorkspace(4);
    route.get = (path) => Promise.resolve(path.includes("/rows") ? { rows: [row], nextCursor: null, truncated: false } : bundle);
    const onIconChange = vi.fn();
    const chrome = { actions: <button type="button">Page actions</button>, icon: null, onIconChange };
    render(<DatabaseView collectionId={COLLECTION} chrome={chrome} onSelectView={noop} onOpen={noop} />);
    expect(await screen.findByRole("button", { name: "Page actions" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Database actions" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add icon" }));
    const input = screen.getByLabelText("Icon emoji");
    fireEvent.change(input, { target: { value: "🚀x" } });
    fireEvent.submit(input);
    expect(onIconChange).toHaveBeenCalledWith("🚀");
  });

  it("keeps the host's page actions mounted from loading to ready", async () => {
    bindWorkspace(8);
    route.get = (path) => Promise.resolve(path.includes("/rows") ? { rows: [row], nextCursor: null, truncated: false } : bundle);
    const chrome = { actions: <button type="button">Page actions</button>, icon: null };
    render(<DatabaseView collectionId={COLLECTION} title="Tasks" onTitleChange={noop} chrome={chrome} onSelectView={noop} onOpen={noop} />);
    const actions = screen.getByRole("button", { name: "Page actions" });
    const title = screen.getByLabelText("Page title");
    expect(screen.getByLabelText("Loading database")).toBeTruthy();
    await waitFor(() => expect(screen.queryByLabelText("Loading database")).toBeNull());
    expect(screen.getByRole("button", { name: "Page actions" })).toBe(actions);
    expect(screen.getByLabelText("Page title")).toBe(title);
  });

  it("keeps a typed description while saving and after a failed save, then retries it", async () => {
    bindWorkspace(5);
    route.get = (path) => Promise.resolve(path.includes("/rows") ? { rows: [row], nextCursor: null, truncated: false } : bundle);
    let reject: (error: Error) => void = noop;
    const patch = vi
      .spyOn(databaseApi, "patchCollection")
      .mockImplementationOnce(() => new Promise((_, no) => (reject = no)))
      .mockResolvedValueOnce({ ...collection, description: "Ours", version: 2 });
    render(<DatabaseView collectionId={COLLECTION} onSelectView={noop} onOpen={noop} />);
    fireEvent.click(await screen.findByRole("button", { name: "Add description" }));
    const field = screen.getByLabelText<HTMLTextAreaElement>("Database description");
    fireEvent.change(field, { target: { value: "Ours" } });
    fireEvent.blur(field);
    expect(screen.getByLabelText<HTMLTextAreaElement>("Database description").value).toBe("Ours");
    await act(async () => reject(new Error("offline")));
    expect(screen.getByLabelText<HTMLTextAreaElement>("Database description").value).toBe("Ours");
    await act(async () => void fireEvent.blur(field));
    expect(patch).toHaveBeenCalledTimes(2);
    expect(databaseStore.getState().collections[COLLECTION]?.description).toBe("Ours");
    patch.mockRestore();
  });

  it("does not claim a link was copied when there is no clipboard", async () => {
    bindWorkspace(6);
    route.get = (path) => Promise.resolve(path.includes("/rows") ? { rows: [row], nextCursor: null, truncated: false } : bundle);
    vi.spyOn(accountStore, "getState").mockReturnValue(account);
    render(<DatabaseView collectionId={COLLECTION} onSelectView={noop} onOpen={noop} />);
    fireEvent.click(await screen.findByRole("button", { name: "Database actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy link" }));
    expect(toastStore.getState().map((t) => t.message)).toContain("Couldn't copy link");
    expect(toastStore.getState().map((t) => t.message)).not.toContain("Link copied");
  });
});
