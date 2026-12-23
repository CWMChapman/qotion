import { type MouseEvent, type RefObject, useRef } from "react";
import type { RowId } from "@tn/core/contracts";
import { useIsMobile } from "../../../../common/layout/useIsMobile.ts";
import { useLongPress } from "../../../../common/layout/useLongPress.ts";

export interface RowTouchOptions {
  rowId: RowId;
  /** A just-created row: its title input keeps its own taps and text menu. */
  editing: boolean;
  onOpen: (rowId: RowId) => void;
  openMenu: () => void;
}

/** Phone gestures of a table row: a long press opens the row actions, a tap on the title opens the row. */
export function useRowTouch(rowRef: RefObject<HTMLElement | null>, { rowId, editing, onOpen, openMenu }: RowTouchOptions) {
  const mobile = useIsMobile();
  const none = useRef<HTMLElement>(null);
  /** The press under way became a long press, so a click that follows it is not a tap. */
  const pressed = useRef(false);
  // Off a phone nothing listens, so desktop presses and clicks are never swallowed.
  const longPress = useLongPress(mobile ? rowRef : none, () => {
    pressed.current = true;
    if (!editing) openMenu();
  });
  const onPointerDownCapture = (): void => {
    pressed.current = false;
  };
  const onTitleClick = (event: MouseEvent<HTMLElement>): void => {
    // The value editor is a portal: its clicks reach this cell in React without being inside it.
    if (!mobile || editing || !(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
    event.stopPropagation();
    // React's capture handler runs before the hook's listener on the row, so the swallow happens here.
    if (pressed.current) {
      pressed.current = false;
      event.preventDefault();
      return;
    }
    onOpen(rowId);
  };
  return { onContextMenu: longPress.onContextMenu, onPointerDownCapture, onTitleClick };
}
