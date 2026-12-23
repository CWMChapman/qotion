// Drop rules for sidebar rows: which zones a dragged page may use, and what a drop does.
import { useState, type DragEvent } from "react";
import type { FavoriteItem, PageId } from "@tn/core/contracts";
import { descendantsOf, dropZone, type DropZone } from "./drag.ts";
import { useDrag, type DragState } from "./dragContext.tsx";
import { sidebarActions, sidebarStore } from "./store.ts";
import { targetFor, type TreePage } from "./tree.ts";
import type { MoveTarget } from "./types.ts";
import { useSidebar } from "./useStore.ts";

export interface DropRules {
  dragging: PageId | null;
  page: TreePage;
  zone: DropZone;
  children: Readonly<Record<string, readonly PageId[]>>;
  databaseIds: Readonly<Record<string, true>> | undefined;
}

/** `zone` when the drop is possible, null when the row must refuse it. */
export function allowedZone({ dragging, page, zone, children, databaseIds }: DropRules): DropZone | null {
  // A page cannot go onto itself or below itself (siblings of a descendant are below it too).
  if (dragging === null || descendantsOf(dragging, children).has(page.id)) return null;
  // Dropping into a database would nest the page there without making it a row.
  const parent = zone === "inside" ? page.id : page.parentType === "page" ? page.parentPageId : null;
  return parent !== null && databaseIds?.[parent] === true ? null : zone;
}

interface TreeDropArgs {
  page: TreePage;
  siblings: readonly PageId[];
  childIds: readonly PageId[];
  onMove: (pageId: PageId, target: MoveTarget) => void;
}

export function useTreeDrop({ page, siblings, childIds, onMove }: TreeDropArgs) {
  const drag = useDrag();
  const children = useSidebar((state) => state.children);
  const databaseIds = useSidebar((state) => state.databaseIds);
  const inlineDatabaseIds = useSidebar((state) => state.inlineDatabaseIds);
  const [hovered, setHovered] = useState<DropZone | null>(null);

  const zoneAt = (event: DragEvent<HTMLElement>): DropZone | null => {
    const zone = dropZone(event.clientY, event.currentTarget.getBoundingClientRect());
    return allowedZone({ dragging: drag.draggingId, page, zone, children, databaseIds: { ...databaseIds, ...inlineDatabaseIds } });
  };

  return {
    // A cancelled drag fires no event on the target; forgetting it with the drag id keeps the line from sticking.
    zone: drag.draggingId === null ? null : hovered,
    onDragOver(event: DragEvent<HTMLElement>): void {
      const zone = zoneAt(event);
      if (zone !== null) event.preventDefault();
      setHovered(zone);
    },
    onDragLeave(event: DragEvent<HTMLElement>): void {
      const next = event.relatedTarget;
      if (!(next instanceof Node) || !event.currentTarget.contains(next)) setHovered(null);
    },
    onDrop(event: DragEvent<HTMLElement>): void {
      event.preventDefault();
      setHovered(null);
      const dragging = drag.draggingId;
      const zone = zoneAt(event);
      if (dragging === null || zone === null) return;
      drag.setDragging(null);
      onMove(dragging, targetFor({ page, zone, siblings, children: childIds }));
    },
  };
}

/** Adds a tree page to Favorites (or moves it, if already there) right after `afterPageId`. */
async function favoriteAfter(pageId: PageId, afterPageId: PageId | null): Promise<void> {
  if (pageId === afterPageId) return;
  await sidebarActions.addFavorite(pageId);
  // A failed add has already been reported and rolled back.
  if (!sidebarStore.getState().favorites.some((item) => item.pageId === pageId)) return;
  await sidebarActions.reorderFavorite(pageId, afterPageId);
}

export function dropOnFavoritesHeader(drag: DragState): void {
  const dragging = drag.draggingId;
  if (dragging === null) return;
  drag.setDragging(null);
  void favoriteAfter(dragging, null);
}

interface FavoriteDropArgs {
  item: FavoriteItem;
  index: number;
  favorites: readonly FavoriteItem[];
}

/** A favourite row takes another favourite (reorder) or a tree page (add to Favorites after this row). */
export function useFavoriteDrop({ item, index, favorites }: FavoriteDropArgs) {
  const drag = useDrag();
  return {
    onDragOver(event: DragEvent<HTMLElement>): void {
      if (drag.draggingId !== null || drag.draggingFavoriteId !== null) event.preventDefault();
    },
    onDrop(event: DragEvent<HTMLElement>): void {
      event.preventDefault();
      const fromTree = drag.draggingId;
      if (fromTree !== null) {
        drag.setDragging(null);
        void favoriteAfter(fromTree, item.pageId);
        return;
      }
      const dragging = drag.draggingFavoriteId;
      if (dragging === null || dragging === item.pageId) return;
      drag.setDraggingFavorite(null);
      const zone = dropZone(event.clientY, event.currentTarget.getBoundingClientRect());
      const afterPageId = zone === "before" ? (favorites[index - 1]?.pageId ?? null) : item.pageId;
      // Onto its own place (e.g. the top edge of the row below it) there is nothing to move.
      const currentAfter = favorites[favorites.findIndex((f) => f.pageId === dragging) - 1]?.pageId ?? null;
      if (afterPageId === dragging || afterPageId === currentAfter) return;
      void sidebarActions.reorderFavorite(dragging, afterPageId);
    },
  };
}
