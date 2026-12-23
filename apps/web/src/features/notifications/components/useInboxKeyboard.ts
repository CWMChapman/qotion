import { useEffect, useRef, type KeyboardEvent, type RefObject } from "react";

const ROWS = ".inbox-panel__item";
const TABBABLE = "button:not(:disabled)";

/** Where Tab must jump so focus stays in the panel, or null to let the browser move it. */
function wrapTarget(at: number, last: number, backwards: boolean): number | null {
  if (backwards) return at <= 0 ? last : null;
  return at === last ? 0 : null;
}

/** Arrows move between notification rows; Tab wraps so focus stays in the panel until Escape. */
export function movePanelFocus(event: KeyboardEvent<HTMLElement>): void {
  const arrow = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
  if (arrow === 0 && event.key !== "Tab") return;
  const targets = [...event.currentTarget.querySelectorAll<HTMLElement>(arrow === 0 ? TABBABLE : ROWS)];
  const at = targets.findIndex((el) => el === document.activeElement);
  const last = targets.length - 1;
  const step = at === -1 ? 0 : Math.min(last, Math.max(0, at + arrow));
  const to = arrow !== 0 ? step : wrapTarget(at, last, event.shiftKey);
  if (to === null) return;
  event.preventDefault();
  targets[to]?.focus();
}

/**
 * During the initial load only: focuses the first notification, or the Unread
 * filter until the list has one. Later list changes never move focus.
 */
export function useInitialFocus(panel: RefObject<HTMLElement | null>, rowCount: number, loading: boolean): void {
  const placed = useRef<HTMLElement | null>(null);
  const done = useRef(false);
  useEffect(() => {
    const root = panel.current;
    if (done.current || root === null) return;
    // Once the reader has moved elsewhere, a late list must not steal focus.
    if (placed.current !== null && document.activeElement !== placed.current) return;
    const row = root.querySelector<HTMLElement>(ROWS);
    const target = row ?? root.querySelector<HTMLElement>(".inbox-panel__filter");
    target?.focus({ preventScroll: true });
    placed.current = target;
    done.current = row !== null || (!loading && target !== null);
  }, [panel, rowCount, loading]);
}
