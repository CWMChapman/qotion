import { useEffect, useRef, useState } from "react";
import type { PageId, Thread, UserId, WorkspaceId } from "@tn/core/contracts";
import { getSocket } from "../../common/realtime/index.ts";
import { useAccount, useAccountStore } from "../account/index.ts";
import type { PanelTab } from "./sections.ts";
import { commentsStore } from "./useStore.ts";

interface LiveTarget {
  pageId: PageId;
  accountIndex: number;
  userId: UserId;
  workspaceId: WorkspaceId;
  userName: string | undefined;
  /** False leaves the store to whoever holds it now. Defaults to true. */
  enabled?: boolean;
}

// Live sync: comment events and socket resets refetch the open page; the socket is the one /ws owner.
export function useLiveComments({ pageId, accountIndex, userId, workspaceId, userName, enabled = true }: LiveTarget): void {
  useEffect(() => {
    if (!enabled) return undefined;
    void commentsStore.actions.load({ account: accountIndex, userId, pageId, userName });
    const socket = getSocket(accountIndex, userId, workspaceId);
    const offEvent = socket.subscribe((event) => commentsStore.actions.handleEvent(event));
    const offReset = socket.onReset(() => commentsStore.actions.handleReset());
    return () => {
      offEvent();
      offReset();
    };
  }, [accountIndex, userId, workspaceId, pageId, userName, enabled]);
}

/**
 * Loads a page's threads and keeps them live without the panel, so highlights and counts show on a fresh visit.
 * The store holds one page: pass `enabled: false` while another page (a peeked row) is using it.
 */
export function useCommentSummary(pageId: PageId, enabled: boolean): void {
  const { accountIndex, userId, workspace } = useAccount();
  const userName = useAccountStore((s) => s.current?.user.name);
  useLiveComments({ pageId, accountIndex, userId, workspaceId: workspace.id, userName, enabled });
}

const HIGHLIGHT_MS = 2000;

/** A `?thread=` link: switch to its tab, scroll to it and highlight it for a moment. */
export function useThreadFocus(threadId: string | undefined, threads: readonly Thread[], onTab: (tab: PanelTab) => void) {
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const handled = useRef<string | null>(null);
  const target = threads.find((thread) => thread.id === threadId);
  const tab: PanelTab | undefined = target === undefined ? undefined : target.resolvedAt === null ? "open" : "resolved";
  // Once per link: resolving the linked thread later must not move the reader to its new tab.
  useEffect(() => {
    if (threadId === undefined || tab === undefined || handled.current === threadId) return;
    handled.current = threadId;
    onTab(tab);
    setHighlighted(threadId);
  }, [threadId, tab, onTab]);
  useEffect(() => {
    if (highlighted === null) return undefined;
    const card = document.querySelector(`.comments-panel [data-thread-id="${highlighted}"]`);
    // A flashed comment has scrolled itself into view; scrolling a long thread now could move it out again.
    if (card?.querySelector(".comments-item--flash") === null) card.scrollIntoView?.({ block: "nearest" });
    const timer = setTimeout(() => setHighlighted(null), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [highlighted]);
  return highlighted;
}
