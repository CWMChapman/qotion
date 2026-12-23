// The page's threads and what a ThreadView needs to render and act on them.
import { useSyncExternalStore } from "react";
import type { CommentBody, CommentId, PageId, Thread, ThreadId, UserId } from "@tn/core/contracts";
import { useIsMobile } from "../../common/layout/useIsMobile.ts";
import { toastStore } from "../../common/ui/index.ts";
import { useAccount, useAccountStore } from "../account/index.ts";
import { copyCommentLink } from "./commentLink.ts";
import { threadOfComment } from "./optimistic.ts";
import { useLiveComments } from "./panelHooks.ts";
import { pendingDeletes, removeWithUndo, visibleThreads } from "./pendingDelete.ts";
import { commentsStore, useCommentsStore } from "./useStore.ts";
import type { ThreadViewProps } from "./components/ThreadView.tsx";

const NO_THREADS: readonly Thread[] = [];

export type SharedThreadProps = Pick<ThreadViewProps, "userId" | "nameOf" | "self" | "mentions" | "actions" | "canModerate">;

function resolveThread(threadId: ThreadId, resolved: boolean): void {
  void commentsStore.actions.resolve(threadId, resolved);
  if (!resolved) return;
  toastStore.show({
    message: "Comment resolved",
    action: { label: "Undo", onAction: () => commentsStore.actions.resolve(threadId, false) },
  });
}

/** After a delete, focus goes to the thread's Reply box, or to the composer when the thread is gone. */
function focusAfterDelete(threadId: ThreadId | undefined): void {
  requestAnimationFrame(() => {
    const thread = `[data-thread-id="${threadId ?? ""}"]`;
    // Asked one at a time: a selector list would answer in document order. The open panel wins;
    // with it closed the thread is in the page discussion, where the reply box may wait behind "Reply".
    const target = [
      `.comments-panel ${thread} textarea[aria-label="Reply"]`,
      `${thread} textarea[aria-label="Reply"]`,
      `${thread} > .comments-thread__more:last-child`,
      ".comments-panel__compose textarea",
      ".page-discussion__new textarea",
      '.comments-panel__tab[aria-selected="true"]',
    ]
      .map((selector) => document.querySelector<HTMLElement>(selector))
      .find((element) => element !== null);
    target?.focus();
  });
}

/**
 * Loads the page's threads and keeps them live; pending deletes are already applied.
 * `live: false` only reads the store, for a view whose host already loads the page.
 */
export function useThreadData(pageId: PageId, { live = true } = {}): { threads: Thread[]; shared: SharedThreadProps } {
  const { accountIndex, userId, workspace } = useAccount();
  const mobile = useIsMobile();
  const userName = useAccountStore((s) => s.current?.user.name);
  const role = useAccountStore((s) => s.workspaces.find((w) => w.id === workspace.id)?.role);
  useLiveComments({ pageId, accountIndex, userId, workspaceId: workspace.id, userName, enabled: live });
  const loaded = useCommentsStore((s) => (s.pageId === pageId ? s.threads : NO_THREADS));
  const pending = useSyncExternalStore(pendingDeletes.subscribe, pendingDeletes.get);
  const names = useCommentsStore((s) => s.names);
  const mentionable = useCommentsStore((s) => s.mentionable);
  const shared: SharedThreadProps = {
    userId,
    nameOf: (id: UserId) => (id === userId ? "You" : (names[id] ?? "Member")),
    self: { id: userId, name: userName ?? names[userId] ?? "Member" },
    canModerate: role === "owner" || role === "admin",
    mentions: { items: mentionable, onQuery: (q: string) => commentsStore.actions.suggest(q) },
    actions: {
      reply: (threadId: ThreadId, body: CommentBody) => commentsStore.actions.reply(threadId, body),
      edit: (commentId: CommentId, body: CommentBody) => commentsStore.actions.edit(commentId, body),
      remove: (commentId: CommentId) => {
        const threadId = threadOfComment(loaded, commentId)?.id;
        removeWithUndo({ account: accountIndex, userId, pageId }, commentId);
        // On a phone, focusing a box would raise the keyboard over the Undo toast.
        if (!mobile) focusAfterDelete(threadId);
      },
      resolve: resolveThread,
      copyLink: (threadId: ThreadId, commentId: CommentId) =>
        void copyCommentLink({ workspace: { n: String(accountIndex), slug: workspace.slug }, pageId, threadId, commentId }),
    },
  };
  return { threads: visibleThreads(loaded, pending), shared };
}
