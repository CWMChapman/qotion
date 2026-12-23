// Menu's own key handling only knows menuitems; the page menu also holds switches, so it moves focus itself.
import type { KeyboardEvent } from "react";

const ITEMS = "[role='menuitem']:not(:disabled), [role='switch']:not(:disabled)";

function nextIndex({ key, shiftKey }: KeyboardEvent, at: number, count: number): number | null {
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (key === "ArrowDown" || (key === "Tab" && !shiftKey)) return (at + 1) % count;
  if (key === "ArrowUp" || (key === "Tab" && shiftKey)) return (at - 1 + count) % count;
  return null;
}

/** Attach as `onKeyDownCapture` on a wrapper of the Menu, so it runs before Menu's handler. */
export function moveMenuFocus(event: KeyboardEvent<HTMLElement>): void {
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>(ITEMS)];
  const at = items.findIndex((item) => item === event.target);
  if (at === -1) return;
  const to = nextIndex(event, at, items.length);
  if (to !== null) {
    event.preventDefault();
    items[to]?.focus();
  }
  if (to !== null || event.key === "Enter" || event.key === " ") event.stopPropagation();
}
