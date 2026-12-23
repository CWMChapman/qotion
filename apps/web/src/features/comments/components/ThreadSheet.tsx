// The phone's form of the thread popover: a half-height sheet with only the tapped threads.
// It is not the Comments panel, which is a full-height sheet.
import { useState } from "react";
import type { CommentId, CommentSpan, Thread, ThreadId } from "@tn/core/contracts";
import { Sheet } from "../../../common/ui/Sheet.tsx";
import type { ThreadQuotes } from "../blockQuotes.ts";
import { clientKey } from "../clientKeys.ts";
import type { SharedThreadProps } from "../threadProps.ts";
import { highlightOf, useLeaveEditor, useRevealAboveSheet } from "./sheetAnchor.ts";
import { ThreadView } from "./ThreadView.tsx";
import "./Popovers.css";

export interface ThreadSheetProps {
  list: { threads: readonly Thread[]; shared: SharedThreadProps; quotes: ThreadQuotes["quotes"] };
  threadIds: readonly ThreadId[];
  getAnchorRect: () => { centerY: number } | null;
  onClose: () => void;
  view: { readOnly?: boolean; commentId?: CommentId };
}

/** The row is a button, so its text carries no links or other controls. */
function plainText(spans: readonly CommentSpan[], { nameOf, self }: SharedThreadProps): string {
  return spans
    .map((span) => (span.type === "text" ? span.text : `@${span.userId === self?.id ? self.name : nameOf(span.userId)}`))
    .join("");
}

function Preview({ thread, list, onOpen }: { thread: Thread; list: ThreadSheetProps["list"]; onOpen: () => void }) {
  const first = thread.comments.find((comment) => comment.deletedAt === null);
  const quote = list.quotes[thread.id];
  const replies = thread.comments.length - 1;
  return (
    <button type="button" className="thread-sheet__row" onClick={onOpen}>
      {quote !== undefined ? <span className="thread-popover__quote">{quote}</span> : null}
      {first?.body ? <span className="thread-sheet__text">{plainText(first.body.spans, list.shared)}</span> : null}
      {replies > 0 ? <span className="thread-sheet__count">{replies === 1 ? "1 reply" : `${replies} replies`}</span> : null}
    </button>
  );
}

export function ThreadSheet({ list, threadIds, getAnchorRect, onClose, view }: ThreadSheetProps) {
  const { threads, shared } = list;
  const [pickedId, setPickedId] = useState<ThreadId | null>(
    () => threads.find((t) => t.comments.some((c) => c.id === view.commentId))?.id ?? null,
  );
  const picked = threads.find((thread) => thread.id === pickedId);
  // Resolved or deleted: it must not push itself again if it comes back.
  if (pickedId !== null && picked === undefined) setPickedId(null);
  useLeaveEditor();
  useRevealAboveSheet(() => {
    const line = getAnchorRect();
    return line ? { centerY: line.centerY, from: highlightOf(threadIds) } : null;
  });
  const thread = (shown: Thread) => <ThreadView {...shared} thread={shown} readOnly={view.readOnly} flashCommentId={view.commentId} />;

  return (
    <Sheet open variant="bottom" title="Comments" onClose={onClose}>
      <div className="thread-sheet" data-testid="thread-sheet">
        {threads.length === 1 && threads[0] !== undefined
          ? thread(threads[0])
          : threads.map((t) => <Preview key={clientKey(t.id)} thread={t} list={list} onOpen={() => setPickedId(t.id)} />)}
        {threads.length > 1 && picked !== undefined ? (
          <Sheet open variant="bottom" title="Thread" onClose={() => setPickedId(null)}>
            <div className="thread-sheet">{thread(picked)}</div>
          </Sheet>
        ) : null}
      </div>
    </Sheet>
  );
}
