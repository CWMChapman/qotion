// Page-action keyboard shortcuts, active while the page menu is mounted.
import { useEffect, useRef } from "react";
import { IS_MAC } from "./shortcuts.ts";

export interface PageShortcutHandlers {
  copyLink: () => void;
  /** Absent when the page cannot be changed. */
  duplicate?: () => void;
  moveTo?: () => void;
}

// The phone peek is modal but not a prompt: page shortcuts stay on under it.
const MODAL = "[role=dialog][aria-modal=true]:not(.peek)";

/** An open modal owns the keyboard: the page behind it must not react. */
function inModal(target: EventTarget | null): boolean {
  return document.querySelector(MODAL) !== null || (target instanceof Element && target.closest(MODAL) !== null);
}

export function usePageShortcuts(handlers: PageShortcutHandlers): void {
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      // Ctrl is a text-editing key on macOS (Ctrl+D deletes forward), so only ⌘ counts there.
      const mod = IS_MAC ? event.metaKey : event.ctrlKey;
      if (!mod || event.altKey || event.defaultPrevented || inModal(event.target)) return;
      const key = event.key.toLowerCase();
      const { copyLink, duplicate, moveTo } = latest.current;
      let run: (() => void) | undefined;
      if (event.shiftKey) run = key === "p" ? moveTo : undefined;
      else if (key === "l") run = copyLink;
      else if (key === "d") run = duplicate;
      if (run === undefined) return;
      event.preventDefault();
      run();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
