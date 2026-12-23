// @vitest-environment jsdom
import { CollectionBundle, type CollectionId, type PropertyId, type UserId, View, type ViewId, type WorkspaceId } from "@tn/core/contracts";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../../test/dom.ts";
import type { DatabaseApi } from "../../api.ts";
import { databaseActions } from "../../store.ts";
import { MobileViewSwitcher } from "./MobileViewSwitcher.tsx";

const uid = (n: number): string => `01950000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const WS = uid(1) as WorkspaceId;
const USER = uid(2) as UserId;
const TEAM = uid(3);
const C = uid(10) as CollectionId;
const TITLE = uid(20) as PropertyId;
const [V1, V2, V3] = [30, 31, 32].map((n) => uid(n) as ViewId) as [ViewId, ViewId, ViewId];
const AT = "2026-12-09T10:00:00.000Z";

const viewOf = (id: ViewId, name: string, position: string) =>
  View.parse({
    collectionId: C,
    hostPageId: null,
    config: { v: 1, id, name, type: "table", visible: [TITLE], widths: {}, sorts: [], quickFilters: [] },
    position,
    version: 1,
  });

const BUNDLE = CollectionBundle.parse({
  collection: { id: C, workspaceId: WS, teamId: TEAM, title: "Items", description: "d", isInline: false, parentPageId: null, version: 1, createdAt: AT, updatedAt: AT },
  properties: [{ collectionId: C, def: { v: 1, id: TITLE, name: "Name", type: "title", config: {} }, position: "a0", version: 1 }],
  views: [viewOf(V1, "Alpha", "a0"), viewOf(V2, "Beta", "a1"), viewOf(V3, "Gamma", "a2")],
});

vi.mock("../../store.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../store.ts")>();
  const api = {
    fetchBundle: async () => BUNDLE,
    fetchAllRows: async () => ({ rows: [], truncated: false }),
  } as unknown as DatabaseApi;
  const store = real.createDatabaseStore({ api, accountIndex: () => 0, newId: () => crypto.randomUUID() });
  return { ...real, databaseStore: store, databaseActions: store.actions };
});

setupDom();

describe("MobileViewSwitcher reorder", () => {
  beforeEach(async () => {
    databaseActions.bind(null);
    databaseActions.bind({ userId: USER, workspaceId: WS });
    await databaseActions.loadCollection(C, { viewId: V1 });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders ReorderHandle for multiple views, hides while renaming, and moves on Alt+ArrowUp/Down", () => {
    const moveSpy = vi.spyOn(databaseActions, "moveView").mockResolvedValue(undefined);
    render(<MobileViewSwitcher dbRef={{ collectionId: C, viewId: V1 }} onSelectView={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Alpha" }));
    expect(screen.getAllByRole("button", { name: /^Reorder / })).toHaveLength(3);

    const betaHandle = screen.getByRole("button", { name: "Reorder Beta" });
    fireEvent.keyDown(betaHandle, { key: "ArrowDown", altKey: true });
    expect(moveSpy).toHaveBeenCalledWith(V2, V3);

    moveSpy.mockClear();
    fireEvent.keyDown(betaHandle, { key: "ArrowUp", altKey: true });
    expect(moveSpy).toHaveBeenCalledWith(V2, null);

    // Renaming hides handles
    fireEvent.click(screen.getByRole("button", { name: "Actions for Beta" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    expect(screen.queryAllByRole("button", { name: /^Reorder / })).toHaveLength(0);
  });
});
