import { useLayoutEffect, useMemo } from "react";
import { useLocation } from "../common/routing/index.ts";
import { nextDepth, read, write } from "../common/routing/navDepth.ts";

/** Whether `history.back()` stays inside the app. */
export function useInAppHistory(): { canGoBack: boolean } {
  const { key, action, pathname } = useLocation();
  const next = useMemo(() => nextDepth(read(), { key, action }), [key, action, pathname]);
  useLayoutEffect(() => write(next), [next]);
  return { canGoBack: next.current > 0 };
}
