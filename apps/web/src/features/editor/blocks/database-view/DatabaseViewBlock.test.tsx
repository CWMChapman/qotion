// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Collection, CollectionBundle, CollectionId, Property, PropertyId, UserId, View, ViewId, WorkspaceId, TeamId } from "@tn/core/contracts";
import { ApiError } from "../../../../common/api/index.ts";
import { setupDom } from "../../../../test/dom.ts";
import { databaseActions } from "../../../database/index.ts";
import { DatabaseViewBody } from "./DatabaseViewBlock.tsx";

setupDom();

// The HTTP edge is the only fake: every read goes to `route.get`. The store and the database components run for real.
const route = vi.hoisted(() => ({ get: (path: string): Promise<unknown> => Promise.reject(new Error(`no route for ${path}`)) }));
vi.mock("../../../../common/api/index.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../../common/api/index.ts")>();
  const handle = { client: { get: (path: string) => route.get(path) }, gateway: {}, accounts: { indexFor: () => 0 } };
  return { ...actual, api: () => handle as never };
});

const uid = (n: number): string => `01950000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const USER = uid(1) as UserId;
const TEAM = uid(2) as TeamId;
const COLLECTION = uid(3) as CollectionId;
const TITLE = uid(4) as PropertyId;
const BOARD = uid(8) as ViewId;
const AT = "2026-12-09T10:00:00.000Z";

const collection: Collection = {
  id: COLLECTION,
  workspaceId: uid(10) as WorkspaceId,
  teamId: TEAM,
  title: "Tasks",
  description: "",
  isInline: true,
  parentPageId: null,
  version: 1,
  createdAt: AT,
  updatedAt: AT,
};
const properties: Property[] = [{ collectionId: COLLECTION, def: { v: 1, id: TITLE, name: "Name", type: "title", config: {} }, position: "a0", version: 1 }];
const table: View = {
  collectionId: COLLECTION,
  hostPageId: null,
  position: "a0",
  version: 1,
  config: { v: 1, id: BOARD, name: "Table", type: "table", visible: [TITLE], widths: {}, sorts: [], quickFilters: [] },
};
const bundle: CollectionBundle = { collection, properties, views: [table] };

const noop = (): void => undefined;

describe("DatabaseViewBody", () => {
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

  it("says there is no access when the server answers 404", async () => {
    databaseActions.bind({ userId: USER, workspaceId: uid(21) as WorkspaceId });
    route.get = () => Promise.reject(new ApiError("NOT_FOUND", "collection not found", { status: 404 }));
    render(<DatabaseViewBody databaseId={COLLECTION} viewId={BOARD} onViewChange={noop} />);
    expect(await screen.findByText(/No access/)).toBeTruthy();
  });

  it("renders the database's view tabs once it is ready", async () => {
    databaseActions.bind({ userId: USER, workspaceId: uid(22) as WorkspaceId });
    route.get = (path) => Promise.resolve(path.includes("/rows") ? { rows: [], nextCursor: null, truncated: false } : bundle);
    render(<DatabaseViewBody databaseId={COLLECTION} viewId={BOARD} onViewChange={noop} />);
    const tabs = await screen.findByRole("tablist");
    expect(within(tabs).getByRole("tab", { name: /Table/ })).toBeTruthy();
    expect(screen.queryByText(/No access/)).toBeNull();
  });

  it("shows a placeholder, not a request, when the stored database id is not an id", () => {
    route.get = () => Promise.reject(new Error("must not be requested"));
    render(<DatabaseViewBody databaseId="not-an-id" viewId="" onViewChange={noop} />);
    expect(screen.getByText("No access")).toBeTruthy();
  });
});
