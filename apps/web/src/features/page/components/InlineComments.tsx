// The popover and the new-comment box of one page body.
import type { ReactElement } from "react";
import type { PageId } from "@tn/core/contracts";
import { InlineComposerPopover, ThreadPopover } from "../../comments/index.ts";
import type { CommentsPanelState } from "../useCommentsPanel.ts";

export function InlineComments({ pageId, comments, readOnly }: { pageId: PageId; comments: CommentsPanelState; readOnly: boolean }): ReactElement {
  const { popover, draft } = comments;
  return (
    <>
      {popover !== null && (
        <ThreadPopover
          key={popover.threadIds.join()}
          pageId={pageId}
          threadIds={popover.threadIds}
          getAnchorRect={popover.getAnchorRect}
          commentId={popover.commentId}
          readOnly={readOnly}
          onClose={comments.closePopover}
        />
      )}
      {draft !== null && !readOnly && (
        <InlineComposerPopover
          key={JSON.stringify(draft)}
          pageId={pageId}
          anchor={draft}
          onClose={comments.closeDraft}
          onSent={(threadId, getAnchorRect) => comments.openThreads([threadId], getAnchorRect)}
        />
      )}
    </>
  );
}
