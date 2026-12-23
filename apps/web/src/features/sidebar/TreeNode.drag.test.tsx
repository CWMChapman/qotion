// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PageId, TeamId } from "@tn/core/contracts";
import { setupDom } from "../../test/dom.ts";
import { DragProvider } from "./dragContext.tsx";
import { sidebarStore } from "./store.ts";
import { TreeNode } from "./TreeNode.tsx";
import type { TreePage } from "./tree.ts";

setupDom();

const TEAM = TeamId.parse("01950000-0000-7000-8000-000000000020");

function pageId(n: number): PageId {
  return PageId.parse(`00000000-0000-4000-8000-${String(n).padStart(12, "0")}`);
}

function treePage(id: PageId, title: string, position: string): TreePage {
  return { id, teamId: TEAM, parentType: "team", parentPageId: null, title, icon: null, position, version: 1 };
}

function rowRect(top: number, height: number): DOMRect {
  return { top, height, bottom: top + height, left: 0, right: 200, width: 200, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
}

function setup() {
  const a = treePage(pageId(1), "Alpha", "a0");
  const b = treePage(pageId(2), "Beta", "a1");
  const onMove = vi.fn();
  render(
    <DragProvider>
      <TreeNode page={a} siblings={[a.id, b.id]} onNavigate={() => undefined} onMove={onMove} />
      <TreeNode page={b} siblings={[a.id, b.id]} onNavigate={() => undefined} onMove={onMove} />
    </DragProvider>,
  );
  const rowA = screen.getByText("Alpha").closest("[data-page-id]");
  const rowB = screen.getByText("Beta").closest("[data-page-id]");
  if (rowA === null || rowB === null) throw new Error("tree rows did not render");
  return { a, b, onMove, rowA, rowB };
}

describe("TreeNode drag", () => {
  it("drops between two siblings and moves after the lower one", () => {
    const { a, b, onMove, rowA, rowB } = setup();
    vi.spyOn(rowB, "getBoundingClientRect").mockReturnValue(rowRect(100, 20));

    fireEvent.dragStart(rowA);
    act(() => {
      rowB.dispatchEvent(new MouseEvent("drop", { bubbles: true, cancelable: true, clientY: 118 }));
    });

    expect(onMove).toHaveBeenCalledTimes(1);
    expect(onMove).toHaveBeenCalledWith(a.id, { teamId: TEAM, parentPageId: null, afterId: b.id });
  });

  it("drops at the top edge of a row and moves before it", () => {
    const { b, onMove, rowA, rowB } = setup();
    vi.spyOn(rowA, "getBoundingClientRect").mockReturnValue(rowRect(100, 20));

    fireEvent.dragStart(rowB);
    act(() => {
      rowA.dispatchEvent(new MouseEvent("drop", { bubbles: true, cancelable: true, clientY: 102 }));
    });

    expect(onMove).toHaveBeenCalledTimes(1);
    expect(onMove).toHaveBeenCalledWith(b.id, { teamId: TEAM, parentPageId: null, afterId: null });
  });

  it("refuses drops into an inline database and beside its rows", () => {
    const page = treePage(pageId(1), "Alpha", "a0");
    const database = treePage(pageId(2), "Inline db", "a1");
    const row: TreePage = { ...treePage(pageId(3), "Db row", "a0"), parentType: "page", parentPageId: database.id };
    const onMove = vi.fn();
    // The store has no seeding API; its map is filled in place before the first render.
    Object.assign(sidebarStore.getState().inlineDatabaseIds ?? {}, { [database.id]: true });
    render(
      <DragProvider>
        {[page, database, row].map((node) => (
          <TreeNode key={node.id} page={node} siblings={[node.id]} onNavigate={() => undefined} onMove={onMove} />
        ))}
      </DragProvider>,
    );

    fireEvent.dragStart(screen.getByText("Alpha"));
    // clientY picks the zone on a 20px row: 102 before, 110 inside, 118 after.
    for (const [title, clientY] of [["Inline db", 110], ["Db row", 102], ["Db row", 118]] as const) {
      const target = screen.getByText(title).closest("[data-page-id]");
      if (target === null) throw new Error(`row ${title} did not render`);
      vi.spyOn(target, "getBoundingClientRect").mockReturnValue(rowRect(100, 20));
      act(() => {
        target.dispatchEvent(new MouseEvent("drop", { bubbles: true, cancelable: true, clientY }));
      });
    }

    expect(onMove).not.toHaveBeenCalled();
  });
});
