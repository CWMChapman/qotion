// Apart from useStore.ts because pendingDelete.ts imports the store.
import { useMemo, useSyncExternalStore } from "react";
import type { PageId } from "@tn/core/contracts";
import { inlineThreadsOf } from "./optimistic.ts";
import { pendingDeletes, visibleThreads } from "./pendingDelete.ts";
import type { InlineThread } from "./types.ts";
import { useCommentsStore } from "./useStore.ts";

const NO_INLINE: readonly InlineThread[] = [];

/** The page's open threads that hang in the text, for highlights and margin counts; a stable reference. */
export function useInlineThreads(pageId: PageId): readonly InlineThread[] {
  const inline = useCommentsStore((state) => (state.pageId === pageId ? state.inlineThreads : NO_INLINE));
  const pending = useSyncExternalStore(pendingDeletes.subscribe, pendingDeletes.get);
  // A thread whose last comment is waiting out its Undo window is already gone for the reader.
  return useMemo(() => (pending.size === 0 ? inline : inlineThreadsOf(visibleThreads(inline, pending))), [inline, pending]);
}
