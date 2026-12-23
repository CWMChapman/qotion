import { useCallback, useLayoutEffect, useRef } from "react";

/** One function identity for the component's life that always calls the latest `fn`, so memoized children are not re-rendered by a new closure. */
export function useStableCallback<A extends unknown[]>(fn: (...args: A) => void): (...args: A) => void {
  const latest = useRef(fn);
  useLayoutEffect(() => {
    latest.current = fn;
  });
  return useCallback((...args: A) => latest.current(...args), []);
}
