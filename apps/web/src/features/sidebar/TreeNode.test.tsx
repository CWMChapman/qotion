// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PageId, TeamId, ViewId } from "@tn/core/contracts";
import { setupDom } from "../../test/dom.ts";
import { DragProvider } from "./dragContext.tsx";
import { TreeNode } from "./TreeNode.tsx";
import type { TreePage } from "./tree.ts";

setupDom();

const fixtures = vi.hoisted(() => {
  const team = "01950000-0000-7000-8000-000000000020" as TeamId;
  const aId = "00000000-0000-4000-8000-000000000001" as PageId;
  const bId = "00000000-0000-4000-8000-000000000002" as PageId;
  const cId = "00000000-0000-4000-8000-000000000003" as PageId;
  const dbId = "00000000-0000-4000-8000-000000000004" as PageId;
  const v1Id = "00000000-0000-4000-8000-000000000011" as ViewId;
  const v2Id = "00000000-0000-4000-8000-000000000012" as ViewId;
  const pageA: TreePage = {
    id: aId,
    teamId: team,
    parentType: "team",
    parentPageId: null,
    title: "Event Planner",
    icon: null,
    position: "a0",
    version: 1,
  };
  const pageB: TreePage = {
    id: bId,
    teamId: team,
    parentType: "team",
    parentPageId: null,
    title: "Notes",
    icon: null,
    position: "a1",
    version: 1,
  };
  const pageC: TreePage = {
    id: cId,
    teamId: team,
    parentType: "page",
    parentPageId: aId,
    title: "Subpage",
    icon: null,
    position: "a0",
    version: 1,
  };
  const pageDb: TreePage = {
    id: dbId,
    teamId: team,
    parentType: "team",
    parentPageId: null,
    title: "Roadmap DB",
    icon: null,
    position: "a2",
    version: 1,
  };
  return { team, aId, bId, cId, dbId, v1Id, v2Id, pageA, pageB, pageC, pageDb };
});

vi.mock("./store.ts", async () => {
  const { buildChildren } = await import("./tree.ts");
  const pages = {
    [fixtures.aId]: fixtures.pageA,
    [fixtures.bId]: fixtures.pageB,
    [fixtures.cId]: fixtures.pageC,
    [fixtures.dbId]: fixtures.pageDb,
  };
  let state = {
    teams: [{ id: fixtures.team, name: "General", visibility: "open" as const }],
    pages,
    children: buildChildren(pages),
    databaseIds: { [fixtures.dbId]: true as const },
    favorites: [],
    lastTrashed: null,
    expanded: {},
    viewsByPage: {
      [fixtures.dbId]: [
        { id: fixtures.v1Id, name: "Default view", type: "table" as const, position: "a0" },
        { id: fixtures.v2Id, name: "Calendar", type: "calendar" as const, position: "a1" },
      ],
    },
    loading: false,
    loaded: true,
    error: null,
  };
  const listeners = new Set<() => void>();
  const EMPTY: readonly PageId[] = [];
  const selectors = {
    childrenOf: (s: typeof state, parent: { parentType: string; parentPageId: PageId | null; teamId: TeamId }) => {
      const key =
        parent.parentType === "team"
          ? `team:${parent.teamId}`
          : parent.parentPageId !== null
            ? `page:${parent.parentPageId}`
            : null;
      return key === null ? EMPTY : (s.children[key] ?? EMPTY);
    },
    page: (s: typeof state, id: PageId) => s.pages[id],
    isFavorite: () => false,
  };
  return {
    sidebarStore: {
      getState: () => state,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      actions: {},
      selectors,
    },
    sidebarActions: {
      setExpanded: (pageId: PageId, open: boolean) => {
        const expanded: Record<string, true> = { ...state.expanded };
        if (open) expanded[pageId] = true;
        else delete expanded[pageId];
        state = { ...state, expanded };
        for (const listener of listeners) listener();
      },
      rename: vi.fn(),
      loadCollectionViews: vi.fn(),
      create: vi.fn(async () => null),
      addFavorite: vi.fn(async () => undefined),
      removeFavorite: vi.fn(async () => undefined),
      duplicate: vi.fn(async () => null),
      trash: vi.fn(async () => undefined),
      move: vi.fn(async () => undefined),
      showToast: vi.fn(),
    },
    sidebarSelectors: selectors,
  };
});

describe("TreeNode children & route hrefs", () => {
  it("excludes self and siblings from children, gives childless pages no chevron, and uses route workspace", () => {
    window.history.replaceState(null, "", "/u/2/w/ada-1a2b");
    render(
      <DragProvider>
        <TreeNode
          page={fixtures.pageA}
          siblings={[fixtures.aId, fixtures.bId]}
          onNavigate={() => undefined}
          onMove={() => undefined}
        />
        <TreeNode
          page={fixtures.pageB}
          siblings={[fixtures.aId, fixtures.bId]}
          onNavigate={() => undefined}
          onMove={() => undefined}
        />
      </DragProvider>,
    );

    // Childless sibling "Notes" has nothing to open.
    expect(screen.queryByRole("button", { name: /(Expand|Collapse) Notes/ })).toBeNull();

    // Parent "Event Planner" has an enabled toggle; expanding shows only "Subpage", never itself or "Notes".
    const expandA = screen.getByRole("button", { name: "Expand Event Planner" }) as HTMLButtonElement;
    expect(expandA.disabled).toBe(false);
    fireEvent.click(expandA);

    expect(screen.getAllByText("Event Planner")).toHaveLength(1);
    expect(screen.getAllByText("Notes")).toHaveLength(1);
    expect(screen.getAllByText("Subpage")).toHaveLength(1);

    const linkA = screen.getByRole("link", { name: "Event Planner" });
    expect(linkA.getAttribute("href")).toBe(`/u/2/w/ada-1a2b/p/${fixtures.aId}`);
    const linkC = screen.getByRole("link", { name: "Subpage" });
    expect(linkC.getAttribute("href")).toBe(`/u/2/w/ada-1a2b/p/${fixtures.cId}`);
  });

  it("renders a table icon and expands a database page to list its views in order", () => {
    window.history.replaceState(null, "", "/u/2/w/ada-1a2b");
    render(
      <DragProvider>
        <TreeNode page={fixtures.pageDb} siblings={[fixtures.dbId]} onNavigate={() => undefined} onMove={() => undefined} />
      </DragProvider>,
    );

    const expandDb = screen.getByRole("button", { name: "Expand Roadmap DB" }) as HTMLButtonElement;
    expect(expandDb.disabled).toBe(false);
    fireEvent.click(expandDb);

    const view1 = screen.getByRole("link", { name: "Default view" });
    const view2 = screen.getByRole("link", { name: "Calendar" });
    expect(view1.getAttribute("href")).toBe(`/u/2/w/ada-1a2b/p/${fixtures.dbId}?v=${fixtures.v1Id}`);
    expect(view2.getAttribute("href")).toBe(`/u/2/w/ada-1a2b/p/${fixtures.dbId}?v=${fixtures.v2Id}`);
    expect(screen.queryByRole("button", { name: "Add sub-page in Roadmap DB" })).toBeNull();
    expect(screen.getByRole("button", { name: "New row in Roadmap DB" })).toBeTruthy();
  });

  it("opens the same action menu from the '…' button and right-click, and supports '+' sub-page", () => {
    window.history.replaceState(null, "", "/u/2/w/ada-1a2b");
    render(
      <DragProvider>
        <TreeNode page={fixtures.pageB} siblings={[fixtures.aId, fixtures.bId]} onNavigate={() => undefined} onMove={() => undefined} />
      </DragProvider>,
    );

    expect(screen.getByRole("button", { name: "Add sub-page in Notes" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Actions for Notes" }));
    expect(screen.getByRole("menuitem", { name: "Add to Favorites" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Duplicate" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Rename" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Copy link" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Move to…" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Open in new tab" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Move to Trash" })).toBeTruthy();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menuitem", { name: "Move to Trash" })).toBeNull();

    const row = screen.getByText("Notes").closest("[data-page-id]");
    if (row === null) throw new Error("missing row");
    fireEvent.contextMenu(row);
    expect(screen.getByRole("menuitem", { name: "Move to Trash" })).toBeTruthy();
  });
});
