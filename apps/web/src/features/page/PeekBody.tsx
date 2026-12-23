import { Suspense, useLayoutEffect, useState } from "react";
import type { ReactElement } from "react";
import { CommentId, PageId, type RowId } from "@tn/core/contracts";
import { Skeleton } from "../../common/ui/Skeleton.tsx";
import { useAccount } from "../account/index.ts";
import {
  CommentsPanel,
  useCommentSummary,
  useInlineThreads,
} from "../comments/index.ts";
import { CollabEditor } from "../editor/index.ts";
import { InlineComments } from "./components/InlineComments.tsx";
import { useBlockMove } from "./components/MoveBlocksDialog.tsx";
import { RowDiscussion } from "./RowDiscussion.tsx";
import { type CommentsPanelState, useCommentsPanel } from "./useCommentsPanel.ts";

/**
 * The comments store holds one page at a time, so the peek's comments must not load while the host page's drawer is
 * live: it would take over the drawer's threads and writes. Starts true so nothing loads before the check.
 */
function useHostDrawerOpen(): boolean {
  const [open, setOpen] = useState(true);
  useLayoutEffect(() => {
    const check = (): void => setOpen(document.querySelector(".page-comments-drawer") !== null);
    check();
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  return open;
}

function PeekDiscussion({ pageId, comments }: { pageId: PageId; comments: CommentsPanelState }): ReactElement {
  useCommentSummary(pageId, true);
  return (
    <div className="peek-comments">
      <RowDiscussion pageId={pageId} linked={comments.linked} />
      {/* Only for a linked thread the page no longer shows: resolved, or its text deleted. */}
      {comments.open && (
        <>
          <button type="button" className="peek-comments__hide" onClick={comments.close}>
            Hide comments
          </button>
          <CommentsPanel
            pageId={pageId}
            onSelectBlock={comments.selectBlock}
            onSelectThread={comments.selectThread}
            focus={linkFocus()}
          />
        </>
      )}
    </div>
  );
}

function linkFocus(): { threadId?: string; commentId?: CommentId | undefined } {
  const query = new URLSearchParams(window.location.search);
  const threadId = query.get("thread");
  return threadId === null ? {} : { threadId, commentId: CommentId.safeParse(query.get("comment")).data };
}

/** Comments and the live page body of a peeked row, as on its full page. Mount with `key={rowId}`. */
export function PeekBody({ rowId }: { rowId: RowId }): ReactElement {
  const account = useAccount();
  const hostDrawerOpen = useHostDrawerOpen();
  const pageId = PageId.parse(rowId);
  const comments = useCommentsPanel(pageId, hostDrawerOpen ? null : "peek");
  const inlineThreads = useInlineThreads(pageId);
  const live = !hostDrawerOpen;
  const blockMove = useBlockMove(
    pageId,
    { account: account.accountIndex, userId: account.userId, workspaceId: account.workspace.id },
    { n: String(account.accountIndex), slug: account.workspace.slug },
  );

  return (
    <>
      {live && <PeekDiscussion pageId={pageId} comments={comments} />}
      <div className="page-body peek-body">
        <Suspense fallback={<Skeleton className="editor-skeleton" label="Loading editor" />}>
          <CollabEditor
            pageId={pageId}
            workspaceId={account.workspace.id}
            workspaceSlug={account.workspace.slug}
            account={account.accountIndex}
            userId={account.userId}
            userName=""
            inlineThreads={inlineThreads}
            activeThreadId={comments.activeThreadId}
            draftAnchor={comments.draft}
            onOpenThreads={live ? comments.openThreads : undefined}
            onCommentRange={live ? comments.commentRange : undefined}
            focusBlockId={comments.selectedBlockId}
            onCommentBlock={live ? comments.commentBlock : undefined}
            onMoveBlocks={blockMove.onMoveBlocks}
          />
        </Suspense>
      </div>
      {live && <InlineComments pageId={pageId} comments={comments} readOnly={false} />}
      {blockMove.ui}
    </>
  );
}
