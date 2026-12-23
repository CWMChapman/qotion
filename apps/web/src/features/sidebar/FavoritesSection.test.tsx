// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PageId, TeamId } from "@tn/core/contracts";
import { setupDom } from "../../test/dom.ts";
import { DragProvider } from "./dragContext.tsx";
import { FavoritesSection } from "./FavoritesSection.tsx";

setupDom();

const fixtures = vi.hoisted(() => {
  const team = "01950000-0000-7000-8000-000000000020" as TeamId;
  const aId = "00000000-0000-4000-8000-000000000001" as PageId;
  const bId = "00000000-0000-4000-8000-000000000002" as PageId;
  const favorites = [
    { pageId: aId, title: "Alpha", icon: null, teamId: team, parentType: "team" as const, collectionId: null, position: "a0", createdAt: "2026-12-09T11:00:00.000Z" },
    { pageId: bId, title: "Beta", icon: null, teamId: team, parentType: "team" as const, collectionId: null, position: "a1", createdAt: "2026-12-09T11:00:00.000Z" },
  ];
  return { team, aId, bId, favorites };
});

const actionsMock = vi.hoisted(() => ({
  reorderFavorite: vi.fn(async () => undefined),
  removeFavorite: vi.fn(async () => undefined),
  trash: vi.fn(async () => undefined),
}));

vi.mock("./store.ts", () => {
  const state = {
    teams: [{ id: fixtures.team, name: "General", visibility: "open" as const, kind: "team" as const }],
    pages: {},
    children: {},
    databaseIds: {},
    viewsByPage: {},
    favorites: fixtures.favorites,
    lastTrashed: null,
    expanded: {},
    loading: false,
    loaded: true,
    error: null,
  };
  const selectors = {
    childrenOf: () => [],
    page: () => undefined,
    isFavorite: () => true,
  };
  return {
    sidebarStore: { getState: () => state, subscribe: () => () => undefined, actions: actionsMock, selectors },
    sidebarActions: actionsMock,
    sidebarSelectors: selectors,
  };
});

describe("FavoritesSection", () => {
  it("renders favorite rows, opens menu, and supports drag reorder", () => {
    window.history.replaceState(null, "", "/u/2/w/ada-1a2b");
    render(
      <DragProvider>
        <FavoritesSection onNavigate={() => undefined} />
      </DragProvider>,
    );

    expect(screen.getByRole("region", { name: "Favorites" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Alpha" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Beta" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Favorite actions for Alpha" }));
    expect(screen.getByRole("menuitem", { name: "Remove from Favorites" })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });

    const rowA = screen.getByText("Alpha").closest("[data-favorite-id]");
    const rowB = screen.getByText("Beta").closest("[data-favorite-id]");
    if (rowA === null || rowB === null) throw new Error("missing favorite rows");
    vi.spyOn(rowB, "getBoundingClientRect").mockReturnValue({
      top: 100, height: 20, bottom: 120, left: 0, right: 200, width: 200, x: 0, y: 100, toJSON: () => ({}),
    } as DOMRect);

    fireEvent.dragStart(rowA);
    act(() => {
      rowB.dispatchEvent(new MouseEvent("drop", { bubbles: true, cancelable: true, clientY: 118 }));
    });
    expect(actionsMock.reorderFavorite).toHaveBeenCalledWith(fixtures.aId, fixtures.bId);
  });
});
