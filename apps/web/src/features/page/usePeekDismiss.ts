import { useEffect, useRef } from "react";

/** Open menus, popovers and dialogs: Escape or a click belongs to them, not to the peek. */
const OVERLAYS = '.popover, [role="menu"], [role="dialog"]:not(.peek), [role="alertdialog"], [role="listbox"], .bn-suggestion-menu';
/** Clicks that must not close the peek: the peek itself, overlays, and anything that opens a (different) row. */
const KEEP_OPEN = `.peek, ${OVERLAYS}, .open-btn, .b-card, .cal-card, .page-comments-drawer`;

function isTextEntry(el: Element): el is HTMLElement {
  return el instanceof HTMLElement && (el.matches("input, textarea") || el.isContentEditable);
}

/**
 * Notion side-peek dismissal. Escape first leaves a text field inside the peek, then closes it; a pointer down on
 * the page area outside the peek closes it. Both are ignored while a menu, popover or dialog is open.
 */
export function usePeekDismiss(onClose: () => void): void {
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    let overlayWasOpen = false;
    // Capture phase: record overlays before their own Escape handlers remove them.
    const onCapture = (event: KeyboardEvent): void => {
      if (event.key === "Escape") overlayWasOpen = document.querySelector(OVERLAYS) !== null;
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented || overlayWasOpen) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target !== null && target.closest(OVERLAYS) !== null) return;
      if (target !== null && isTextEntry(target) && target.closest(".peek") !== null) {
        event.preventDefault();
        target.blur();
        return;
      }
      close.current();
    };
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Element) || target.closest(".main") === null) return;
      if (target.closest(KEEP_OPEN) !== null || document.querySelector(OVERLAYS) !== null) return;
      close.current();
    };
    window.addEventListener("keydown", onCapture, true);
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onCapture, true);
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, []);
}
