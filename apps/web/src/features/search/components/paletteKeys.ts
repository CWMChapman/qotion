import type { KeyboardEvent } from "react";
import type { DisplayItem, SearchPanelModel } from "./useSearchPanel.ts";

export interface InputKeyActions {
  panel: Pick<SearchPanelModel, "items" | "cur" | "stale" | "holdEnter" | "moveActive" | "openInNewTab">;
  go: (item: DisplayItem | undefined) => void;
  close: () => void;
}

/** Arrows move the highlight; Enter opens it, in a new tab with Cmd or Ctrl. */
export function onInputKey(e: KeyboardEvent<HTMLInputElement>, { panel, go, close }: InputKeyActions): void {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    panel.moveActive(e.key === "ArrowDown" ? 1 : -1);
  } else if (e.key === "Enter") {
    // Enter that confirms an IME composition is not a choice of result.
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    choose({ panel, go, close }, e.metaKey || e.ctrlKey);
  }
}

function choose({ panel, go, close }: InputKeyActions, newTab: boolean): void {
  if (panel.stale) {
    // A new tab cannot be opened later: the browser would block it.
    if (!newTab) panel.holdEnter(go);
    return;
  }
  const target = panel.items[panel.cur];
  if (target !== undefined && newTab) {
    close();
    panel.openInNewTab(target.pageId);
  } else go(target);
}

/** Tab and Shift+Tab: the next control inside the dialog, wrapping at both ends. */
export function cycleFocus(dialog: HTMLElement, step: 1 | -1): void {
  const controls = [...dialog.querySelectorAll<HTMLElement>('input, button:not([tabindex="-1"]):not(:disabled)')];
  const at = controls.findIndex((el) => el === document.activeElement);
  const from = at === -1 && step === -1 ? 0 : at;
  controls[(from + step + controls.length) % controls.length]?.focus();
}
