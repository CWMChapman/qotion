import { useEffect } from "react";
import { OVERLAY, watchDrawerDrag } from "./drawerDrag.ts";

/**
 * The mobile drawer: pull it from the left edge or push it back (drawerDrag), and Escape closes it. `onOpen` is
 * undefined where there is no drawer.
 */
export function useDrawerGestures(open: boolean, close: () => void, onOpen?: () => void): void {
  useEffect(() => {
    if (!open && onOpen === undefined) return;
    const unwatch = watchDrawerDrag(open, (next) => {
      if (next) onOpen?.();
      else close();
    });
    // On window, so that overlays listening on document have already claimed the key.
    const onKey = (event: KeyboardEvent): void => {
      if (!open || event.key !== "Escape" || event.defaultPrevented) return;
      if (event.target instanceof Element && event.target.matches("input, textarea")) return;
      if (document.querySelector(OVERLAY) !== null) return;
      close();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      unwatch();
      window.removeEventListener("keydown", onKey);
    };
  }, [open, close, onOpen]);
}
