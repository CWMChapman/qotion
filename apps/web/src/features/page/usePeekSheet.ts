// The peek's exit, and its phone form: a full-screen sheet with its own bar.
import { useLayoutEffect, useRef, type RefObject } from "react";
import { useIsMobile } from "../../common/layout/useIsMobile.ts";
import { leaveGhost } from "../../common/ui/sheetDom.ts";

/** Desktop: only a close slides (not opening the row as a page, or leaving), and not with reduced motion. */
function slidesOut(path: string): boolean {
  return window.location.pathname === path && window.matchMedia?.("(prefers-reduced-motion: no-preference)").matches === true;
}

export function usePeekSheet(rootRef: RefObject<HTMLElement | null>) {
  const mobile = useIsMobile();

  // The page the peek is over, as of the last commit.
  const path = useRef("");
  useLayoutEffect(() => {
    path.current = window.location.pathname;
  });

  // The route unmounts the peek to close it (Back included), so the exit slides an inert copy out.
  useLayoutEffect(() => {
    const node = rootRef.current;
    if (node === null) return;
    return () => {
      if (!mobile && !slidesOut(path.current)) return;
      const top = node.scrollTop;
      // The center peek's dimming leaves with the panel.
      const backdrop = node.previousElementSibling;
      if (backdrop instanceof HTMLElement && backdrop.matches(".peek-backdrop")) leaveGhost(backdrop);
      leaveGhost(node);
      queueMicrotask(() => {
        const ghost = document.querySelector("body > .peek.sheet-root--leaving");
        if (ghost !== null) ghost.scrollTop = top;
      });
    };
  }, [mobile, rootRef]);

  return {
    mobile,
    props: {
      role: mobile ? ("dialog" as const) : undefined,
      "aria-modal": mobile || undefined,
    },
  };
}
