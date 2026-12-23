import { createContext, useContext, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import type { PageId } from "@tn/core/contracts";

export interface DragState {
  draggingId: PageId | null;
  setDragging(id: PageId | null): void;
  /** A Favorites row being dragged. Kept apart so tree and team drop targets never move the real page. */
  draggingFavoriteId: PageId | null;
  setDraggingFavorite(id: PageId | null): void;
}

const DragContext = createContext<DragState | null>(null);

export function useDrag(): DragState {
  const state = useContext(DragContext);
  if (state === null) throw new Error("useDrag() must be used inside <DragProvider>");
  return state;
}

export function useDragOptional(): DragState | null {
  return useContext(DragContext);
}

/** Holds the page id being dragged across sidebar sections; the drop handler decides where it lands. */
export function DragProvider({ children }: { children: ReactNode }): ReactElement {
  const [draggingId, setDraggingId] = useState<PageId | null>(null);
  const [draggingFavoriteId, setDraggingFavorite] = useState<PageId | null>(null);
  const value = { draggingId, setDragging: setDraggingId, draggingFavoriteId, setDraggingFavorite };
  return <DragContext.Provider value={value}>{children}</DragContext.Provider>;
}
