// Waits for what a `?thread=` link needs (the threads, the editor's first sync, the highlight) and says where
// the thread is shown.
import type { Thread, ThreadId } from "@tn/core/contracts";
import { commentsStore, currentOrphans } from "../comments/index.ts";

/** "panel" is for pages whose threads show there: a database (no editor) and a page in Trash (read-only). */
export type LinkScope = "page" | "peek" | "panel";

const ROOTS: Record<Exclude<LinkScope, "panel">, { editor: string; discussion: string }> = {
  page: { editor: ".page-body:not(.peek-body)", discussion: ".page-inner .page-discussion" },
  peek: { editor: ".peek-body", discussion: ".peek .page-discussion" },
};

export interface LinkOutcome {
  popover(threadId: ThreadId, getAnchorRect: () => { top: number; bottom: number; centerY: number } | null): void;
  discussion(threadId: ThreadId): void;
  panel(): void;
  missing(): void;
}

export interface LinkRequest {
  pageId: string;
  threadId: string;
  scope: LinkScope;
}

const TICK_MS = 100;
/** How long a thread may stay without its place on the page, once the editor shows the page. */
const PLACE_MS = 5000;
const SYNC_MS = 15_000;

function scrollerOf(element: Element): Element | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if ((overflow === "auto" || overflow === "scroll") && node.scrollHeight > node.clientHeight) return node;
  }
  return document.scrollingElement;
}

/** Unfolds the toggles above it, then brings it to about a third of the window. */
function reveal(element: Element): void {
  for (let node = element.parentElement; node; node = node.parentElement) {
    node.querySelector<HTMLElement>(':scope > .bn-toggle-wrapper[data-show-children="false"] > .bn-toggle-button')?.click();
  }
  const top = element.getClientRects()[0]?.top;
  if (top !== undefined) scrollerOf(element)?.scrollBy?.({ top: top - window.innerHeight / 3 });
}

function showInline(root: string, threadId: ThreadId, outcome: LinkOutcome): boolean {
  const find = (): Element | null => document.querySelector(`${root} [data-thread-ids*="${threadId}"]`);
  const found = find();
  if (!found) return false;
  reveal(found);
  outcome.popover(threadId, () => {
    const rect = find()?.getClientRects()[0];
    return rect ? { top: rect.top, bottom: rect.bottom, centerY: (rect.top + rect.bottom) / 2 } : null;
  });
  return true;
}

function showDiscussion(root: string, threadId: ThreadId, outcome: LinkOutcome): boolean {
  const card = document.querySelector(`${root} [data-thread-id="${threadId}"]`);
  if (!card) return false;
  card.scrollIntoView?.({ block: "center" });
  outcome.discussion(threadId);
  return true;
}

/** True once the thread has been shown. */
function show(thread: Thread, scope: LinkScope, outcome: LinkOutcome): boolean {
  const live = thread.resolvedAt === null && !currentOrphans().has(thread.id);
  if (!live || scope === "panel") {
    outcome.panel();
    return true;
  }
  const roots = ROOTS[scope];
  return thread.blockId === null
    ? showDiscussion(roots.discussion, thread.id, outcome)
    : showInline(roots.editor, thread.id, outcome);
}

const isGone = (thread: Thread): boolean => thread.comments.length > 0 && thread.comments.every((c) => c.deletedAt !== null);

/** Returns the way to give up. */
export function followThreadLink({ pageId, threadId, scope }: LinkRequest, outcome: LinkOutcome): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let refreshed = false;
  let waited = 0;
  let placing = 0;
  const later = (): void => {
    waited += TICK_MS;
    timer = setTimeout(() => void step(), TICK_MS);
  };
  const notFound = async (error: unknown): Promise<void> => {
    // The list may predate the comment the link is about.
    if (refreshed) return error === null ? outcome.missing() : outcome.panel();
    refreshed = true;
    await commentsStore.actions.refresh();
    return step();
  };
  const step = async (): Promise<void> => {
    if (stopped) return;
    const state = commentsStore.getState();
    if (state.pageId !== pageId || state.loading) {
      if (waited < SYNC_MS) later();
      return;
    }
    const thread = state.threads.find((t) => t.id === threadId);
    if (thread === undefined || isGone(thread)) return notFound(state.error);
    if (show(thread, scope, outcome)) return;
    const synced = scope !== "panel" && document.querySelector(`${ROOTS[scope].editor} .bn-editor`) !== null;
    if (synced) placing += TICK_MS;
    if (placing >= PLACE_MS || waited >= SYNC_MS) return outcome.panel();
    later();
  };
  // Not within the caller's effect: strict mode runs it twice.
  timer = setTimeout(() => void step(), 0);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
