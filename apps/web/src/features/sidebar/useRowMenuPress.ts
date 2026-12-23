import type { RefObject } from "react";
import { useIsMobile } from "../../common/layout/useIsMobile.ts";
import { useLongPress } from "../../common/layout/useLongPress.ts";

/** A row's menu by right-click or long press, and whether the row can be dragged. */
export function useRowMenuPress(
  rowRef: RefObject<HTMLElement | null>,
  openMenu: () => void,
  renaming: boolean,
): { mobile: boolean; draggable: boolean; onContextMenu: (event: { preventDefault: () => void }) => void } {
  const mobile = useIsMobile();
  const longPress = useLongPress(rowRef, () => {
    if (!renaming) openMenu();
  });
  return {
    mobile,
    // A phone has Move up/down instead; a draggable row would eat the long press.
    draggable: !renaming && !mobile,
    onContextMenu: (event) => {
      // The rename input keeps its native text menu.
      if (renaming) return;
      longPress.onContextMenu(event);
      event.preventDefault();
      openMenu();
    },
  };
}
