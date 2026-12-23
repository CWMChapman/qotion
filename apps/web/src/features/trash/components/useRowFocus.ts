import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";

/**
 * Keeps focus in the list when a row leaves it. Call the returned function with the leaving row's
 * index before removing it: focus moves to the next row's Restore, else the previous, else the search.
 */
export function useRowFocus(root: RefObject<HTMLElement | null>, entries: readonly unknown[]): (index: number) => void {
  const leaving = useRef<number | null>(null);
  useLayoutEffect(() => {
    const index = leaving.current;
    if (index === null) return;
    leaving.current = null;
    const buttons = root.current?.querySelectorAll<HTMLElement>(".trash-panel__actions button:first-child") ?? [];
    const target = buttons[index] ?? buttons[index - 1] ?? root.current?.querySelector<HTMLElement>('[role="searchbox"]');
    target?.focus();
  }, [root, entries]);
  return useCallback((index: number) => {
    leaving.current = index;
  }, []);
}
