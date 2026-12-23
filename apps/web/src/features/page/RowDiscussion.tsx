import { useState, useSyncExternalStore, type ReactElement } from "react";
import type { PageId } from "@tn/core/contracts";
import { useIsMobile } from "../../common/layout/useIsMobile.ts";
import { useLocation } from "../../common/routing/index.ts";
import { IconComment } from "../../common/ui/index.ts";
import { PageDiscussion, requestedPageComment, subscribePageCommentRequest, useOpenThreadCount } from "../comments/index.ts";
import type { CommentsPanelState } from "./useCommentsPanel.ts";
import "./RowDiscussion.css";

/** A row's page discussions, in the peek and on its page; the phone folds them to one row until asked. The host loads the threads (useCommentSummary). */
export function RowDiscussion({ pageId, linked }: { pageId: PageId; linked: CommentsPanelState["linked"] }): ReactElement {
  const mobile = useIsMobile();
  // The folded row once tapped; with no discussion yet it goes straight to typing.
  const [unfolded, setUnfolded] = useState<{ compose: boolean } | null>(null);
  const linkedThread = new URLSearchParams(useLocation().search).has("thread");
  const count = useOpenThreadCount(pageId);
  // The title's "Add comment" unfolds the row.
  const asked = useSyncExternalStore(subscribePageCommentRequest, requestedPageComment)?.pageId === pageId;
  // Held as state: the discussion that mounts for it may withdraw the request (as a remount does).
  if (asked && mobile && unfolded === null) setUnfolded({ compose: true });
  if (mobile && unfolded === null && !linkedThread && linked === null) {
    return (
      <button type="button" className="peek-comments__row" onClick={() => setUnfolded({ compose: count === 0 })}>
        <IconComment size={20} />
        {count === 0 ? "Add a comment" : `Add a comment (${count})`}
      </button>
    );
  }
  return <PageDiscussion pageId={pageId} always readOnly={false} linked={linked} compose={unfolded?.compose} />;
}
