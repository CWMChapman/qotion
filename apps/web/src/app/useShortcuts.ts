import { useEffect } from "react";
import { useTheme } from "../common/theme/index.ts";
import { closeSearch, isSearchOpen } from "../features/search/index.ts";

interface ShortcutHandlers {
  onSearch: () => void;
  onToggleSidebar: () => void;
  onNewPage: () => void;
}

type ShortcutActions = ShortcutHandlers & { onToggleTheme: () => void };

/** Text selected in the page editor: Cmd/Ctrl+K then belongs to the editor's "add link". */
function hasEditorSelection(target: EventTarget | null): boolean {
  if (!(target instanceof Element) || target.closest(".page-body [contenteditable]") === null) return false;
  return window.getSelection()?.isCollapsed === false;
}

/** Cmd/Ctrl+[ and ]: back and forward, left to the field when typing in one. */
function historyShortcut(key: string, target: EventTarget | null): (() => void) | null {
  if (target instanceof Element && target.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])") !== null) {
    return null;
  }
  return key === "[" ? () => window.history.back() : () => window.history.forward();
}

/** The theme toggle is the one shortcut a modal leaves alone. */
function isBlockedByModal(key: string, shift: boolean): boolean {
  if (shift && key === "l") return false;
  return document.querySelector('[aria-modal="true"]:not(.peek)') !== null;
}

/** Under a modal, search and new page are off; only the open search palette still answers its own keys. */
function shortcutUnderModal(key: string, shift: boolean): (() => void) | null {
  if (shift || !isSearchOpen()) return null;
  if (key === "k") return closeSearch;
  // The palette is already open: swallow the key so the browser's print dialog does not appear.
  return key === "p" ? () => undefined : null;
}

function shortcutFor(event: KeyboardEvent, handlers: ShortcutActions): (() => void) | null {
  if (!event.metaKey && !event.ctrlKey) return null;
  const key = event.key.toLowerCase();
  if (key === "\\") return handlers.onToggleSidebar;
  if (isBlockedByModal(key, event.shiftKey)) return shortcutUnderModal(key, event.shiftKey);
  return event.shiftKey ? shiftShortcut(key, handlers) : plainShortcut(event, handlers);
}

function shiftShortcut(key: string, handlers: ShortcutActions): (() => void) | null {
  if (key === "n") return handlers.onNewPage;
  return key === "l" ? handlers.onToggleTheme : null;
}

function plainShortcut(event: KeyboardEvent, handlers: ShortcutActions): (() => void) | null {
  const { target } = event;
  const key = event.key.toLowerCase();
  if (key === "[" || key === "]") return historyShortcut(key, target);
  if (key === "p") return handlers.onSearch;
  // The editor's link button claims Cmd+K first and focuses its URL field, so the selection can be gone by now.
  if (key !== "k" || event.defaultPrevented || hasEditorSelection(target)) return null;
  return isSearchOpen() ? closeSearch : handlers.onSearch;
}

/**
 * Registers global workspace keyboard shortcuts (Cmd or Ctrl): K toggles search, P opens it, \ toggles
 * the sidebar, [ and ] go back and forward, Shift+N makes a new page (in Private unless a teamspace page is open), Shift+L flips the theme.
 * Cmd/Ctrl+/ (in the editor) opens the block menu; the editor handles it itself (features/editor/BlockCommandMenu.tsx).
 * While a modal is open, K, P and Shift+N are off (K still closes the search palette).
 */
export function useShortcuts({ onSearch, onToggleSidebar, onNewPage }: ShortcutHandlers): void {
  const { mode, set: setTheme } = useTheme();
  useEffect(() => {
    const onToggleTheme = (): void => setTheme({ mode: mode === "dark" ? "light" : "dark" });
    const onKey = (event: KeyboardEvent): void => {
      const run = shortcutFor(event, { onSearch, onToggleSidebar, onNewPage, onToggleTheme });
      if (run === null) return;
      event.preventDefault();
      run();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onSearch, onToggleSidebar, onNewPage, mode, setTheme]);
}
