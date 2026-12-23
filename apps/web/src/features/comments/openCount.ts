// Apart from useStore.ts because pendingDelete.ts imports the store.
import { useMemo, useSyncExternalStore } from "react";
import type { PageId, Thread } from "@tn/core/contracts";
import { pendingDeletes, visibleThreads } from "./pendingDelete.ts";
import { useCommentsStore } from "./useStore.ts";

const NO_THREADS: readonly Thread[] = [];

/** Unresolved threads of the page, on the page itself and on blocks; 0 until that page's threads are loaded. */
export function useOpenThreadCount(pageId: PageId): number {
  const threads = useCommentsStore((state) => (state.pageId === pageId ? state.threads : NO_THREADS));
  const pending = useSyncExternalStore(pendingDeletes.subscribe, pendingDeletes.get);
  return useMemo(() => visibleThreads(threads, pending).filter((thread) => thread.resolvedAt === null).length, [threads, pending]);
}
