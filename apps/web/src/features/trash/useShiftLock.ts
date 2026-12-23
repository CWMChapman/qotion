import { useCallback, useLayoutEffect, useRef } from "react";

export const SHIFT_LOCK_MS = 400;

/**
 * Returns `isLocked()`: true shortly after a row left the list, so the second click of a double-click
 * does not act on the row that moved under the pointer.
 */
export function useShiftLock(ids: readonly string[]): () => boolean {
  const previous = useRef(ids);
  const lockedUntil = useRef(0);
  useLayoutEffect(() => {
    if (previous.current.some((id) => !ids.includes(id))) lockedUntil.current = Date.now() + SHIFT_LOCK_MS;
    previous.current = ids;
  }, [ids]);
  return useCallback(() => Date.now() < lockedUntil.current, []);
}
