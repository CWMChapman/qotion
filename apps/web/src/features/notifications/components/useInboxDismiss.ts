import { useCallback, useEffect, type RefObject } from "react";

const INBOX_BUTTON = ".inbox-btn";

/**
 * Closes the Inbox on Escape, on a pointerdown outside it (the Inbox button toggles on its own) and when
 * a modal such as search takes focus or opens by shortcut. Returns a close that restores button focus.
 */
export function useInboxDismiss(panel: RefObject<HTMLElement | null>, onClose: () => void): () => void {
  const closeAndRefocus = useCallback(() => {
    document.querySelector<HTMLElement>(INBOX_BUTTON)?.focus();
    onClose();
  }, [onClose]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") onClose();
      else if (event.key === "Escape" && !event.defaultPrevented) {
        // The Inbox is the topmost layer: this Escape must not also close what is under it.
        event.preventDefault();
        event.stopPropagation();
        closeAndRefocus();
      }
    };
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (panel.current?.contains(target) === true || target.closest(INBOX_BUTTON) !== null) return;
      onClose();
    };
    const onFocusIn = (event: FocusEvent): void => {
      if (event.target instanceof Element && event.target.closest('[aria-modal="true"]') !== null) onClose();
    };
    window.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("focusin", onFocusIn);
    };
  }, [panel, onClose, closeAndRefocus]);

  return closeAndRefocus;
}
