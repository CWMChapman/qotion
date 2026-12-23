// The phone's keyboard bar is fixed over the bottom of the scroller, which ProseMirror cannot see: without a
// margin for it, the line being typed goes behind the bar and nothing scrolls.
import { Plugin } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";

/** Room left between the caret line and the bar. */
const GAP_PX = 8;

/** Height hidden at the bottom of the window by the bar and what is under it (the keyboard); 0 without a bar. */
export function coveredByBar(doc: Document): number {
  const bar = doc.querySelector(".mobile-editor-bar");
  const view = doc.defaultView;
  if (bar === null || view === null) return 0;
  return Math.max(0, view.innerHeight - bar.getBoundingClientRect().top);
}

/** The slash menu and the @ menu, which also has a "No results" / "Searching…" form. */
const DOCKED_MENU = ".bn-suggestion-menu, .mention-menu, .mention-menu__empty";

/** The phone's suggestion menu is docked over the page: scrolls the caret line (the "/query") above it. */
export function scrollCaretAboveDockedMenu(view: EditorView): void {
  const menu = view.dom.ownerDocument.querySelector(DOCKED_MENU);
  const scroller = view.dom.closest(".peek, .scroller");
  // Only the docked menu is fixed; the floating desktop one keeps off the caret by itself.
  if (menu === null || scroller === null || getComputedStyle(menu).position !== "fixed") return;
  const hidden = view.coordsAtPos(view.state.selection.head).bottom + GAP_PX - menu.getBoundingClientRect().top;
  if (hidden > 0) scroller.scrollTop += hidden;
}

/** The same, as soon as the menu is in the DOM: it mounts some frames after the keystroke. Returns the canceller. */
export function scrollCaretWhenMenuDocks(view: EditorView): () => void {
  const doc = view.dom.ownerDocument;
  const win = doc.defaultView;
  if (win === null) return () => undefined;
  let frame = 0;
  const attempt = (): void => {
    if (doc.querySelector(DOCKED_MENU) === null) frame = win.requestAnimationFrame(attempt);
    else scrollCaretAboveDockedMenu(view);
  };
  frame = win.requestAnimationFrame(attempt);
  return () => win.cancelAnimationFrame(frame);
}

/**
 * Getters, because ProseMirror reads both props on every scroll and the bar comes and goes. They are defined after
 * construction: `new Plugin` copies the values of `spec.props`, which would freeze them.
 */
export function barScrollMarginPlugin(): Plugin {
  let doc: Document | null = null;
  const covered = (): number => (doc === null ? 0 : coveredByBar(doc));
  const plugin = new Plugin({
    view: (view) => {
      doc = view.dom.ownerDocument;
      return {};
    },
  });
  Object.defineProperties(plugin.props, {
    scrollThreshold: {
      get: () => {
        const bottom = covered();
        return bottom === 0 ? 0 : { top: 0, right: 0, left: 0, bottom };
      },
    },
    scrollMargin: {
      get: () => {
        const bottom = covered();
        return bottom === 0 ? 5 : { top: 5, right: 5, left: 5, bottom: bottom + GAP_PX };
      },
    },
  });
  return plugin;
}
