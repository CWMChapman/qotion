// Apart from useStore.ts, which only holds the store.
import { useEffect, useState } from "react";
import type { PageId } from "@tn/core/contracts";
import { useCommentsStore } from "./useStore.ts";

/** A slow or lost answer does not hold the page body back for longer than this. */
const WAIT_MS = 4000;

/**
 * False until the page's threads were first answered (or failed): discussions drawn above a body that is already
 * on screen push it down. Stays true afterwards. Someone else must load the threads.
 */
export function useThreadsSettled(pageId: PageId, enabled: boolean): boolean {
  const loaded = useCommentsStore((s) => s.pageId === pageId && !s.loading);
  const [settled, setSettled] = useState<PageId | null>(null);
  // Held, so a refetch (or a peek taking the store over) never hides the body again.
  if (loaded && settled !== pageId) setSettled(pageId);
  useEffect(() => {
    if (!enabled) return undefined;
    const timer = setTimeout(() => setSettled(pageId), WAIT_MS);
    return () => clearTimeout(timer);
  }, [pageId, enabled]);
  return !enabled || loaded || settled === pageId;
}
