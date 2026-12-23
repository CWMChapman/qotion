// @vitest-environment jsdom
import type { DragEvent } from "react";
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PageId, TeamId, type FavoriteItem } from "@tn/core/contracts";
import { sidebarActions } from "./store.ts";
import { allowedZone, useFavoriteDrop, type DropRules } from "./useTreeDrop.ts";
import type { TreePage } from "./tree.ts";

const id = (n: number): PageId => PageId.parse(`00000000-0000-4000-8000-${String(n).padStart(12, "0")}`);
const [dragged, child, grandchild, database, row, plain] = [id(1), id(2), id(3), id(4), id(5), id(6)];

function page(pageId: PageId, parentPageId: PageId | null = null): TreePage {
  const teamId = TeamId.parse("01950000-0000-7000-8000-000000000020");
  const parentType = parentPageId === null ? "team" : "page";
  return { id: pageId, teamId, parentType, parentPageId, title: "", icon: null, position: "a0", version: 1 };
}

const rules: Omit<DropRules, "page" | "zone"> = {
  dragging: dragged,
  children: { [`page:${dragged}`]: [child], [`page:${child}`]: [grandchild] },
  databaseIds: { [database]: true },
};

const drag = vi.hoisted(() => ({ draggingId: null, draggingFavoriteId: null as string | null, setDragging: () => {}, setDraggingFavorite: () => {} }));
vi.mock("./dragContext.tsx", () => ({ useDrag: () => drag }));

describe("useFavoriteDrop", () => {
  const favorites = [dragged, child, plain].map((pageId) => ({ pageId }) as FavoriteItem);
  /** Drops favourite `from` on the upper (y=1) or lower (y=29) edge of row `index`. */
  const drop = (from: PageId, index: number, clientY: number): void => {
    drag.draggingFavoriteId = from;
    const { result } = renderHook(() => useFavoriteDrop({ item: favorites[index] as FavoriteItem, index, favorites }));
    const currentTarget = { getBoundingClientRect: () => ({ top: 0, height: 30, bottom: 30 }) };
    result.current.onDrop({ preventDefault: () => {}, clientY, currentTarget } as unknown as DragEvent<HTMLElement>);
  };

  it("makes no reorder call for a drop that leaves the favourite where it is", () => {
    const reorder = vi.spyOn(sidebarActions, "reorderFavorite").mockResolvedValue();
    drop(dragged, 1, 1); // top edge of the row below
    drop(child, 0, 29); // lower edge of the row above
    expect(reorder).not.toHaveBeenCalled();
    drop(dragged, 2, 29);
    expect(reorder).toHaveBeenCalledWith(dragged, plain);
    reorder.mockRestore();
  });
});

describe("allowedZone", () => {
  it("refuses the dragged page and everything below it", () => {
    for (const target of [page(dragged), page(child, dragged), page(grandchild, child)]) {
      for (const zone of ["before", "inside", "after"] as const) expect(allowedZone({ ...rules, page: target, zone })).toBeNull();
    }
  });

  it("refuses a drop into a database, and between a database's children", () => {
    expect(allowedZone({ ...rules, page: page(database), zone: "inside" })).toBeNull();
    expect(allowedZone({ ...rules, page: page(database), zone: "before" })).toBe("before");
    expect(allowedZone({ ...rules, page: page(row, database), zone: "after" })).toBeNull();
  });

  it("allows every zone of an unrelated page, and nothing without a dragged page", () => {
    expect(allowedZone({ ...rules, page: page(plain), zone: "inside" })).toBe("inside");
    expect(allowedZone({ ...rules, dragging: null, page: page(plain), zone: "inside" })).toBeNull();
  });
});
