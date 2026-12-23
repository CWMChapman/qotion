// The card of the thread(s) behind a margin icon or a highlight. Only those threads; the
// page-wide panel is a different surface.
import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { CommentId, PageId, Thread, ThreadId } from "@tn/core/contracts";
import { useIsMobile } from "../../../common/layout/useIsMobile.ts";
import { type ThreadQuotes, useThreadQuotes } from "../blockQuotes.ts";
import { clientKey } from "../clientKeys.ts";
import { type SharedThreadProps, useThreadData } from "../threadProps.ts";
import { commentsStore, useCommentsStore } from "../useStore.ts";
import { type Box, threadSpot, useDismiss, usePlacement, useReturnFocus } from "./popoverBehaviour.ts";
import { editorAt, highlightOf } from "./sheetAnchor.ts";
import { ThreadSheet, type ThreadSheetProps } from "./ThreadSheet.tsx";
import { ThreadView } from "./ThreadView.tsx";
import "./Popovers.css";

export interface ThreadPopoverProps {
  pageId: PageId;
  /** In the order to show them. */
  threadIds: readonly ThreadId[];
  /** The line the popover belongs to, in client coordinates. */
  getAnchorRect: () => { top: number; bottom: number; centerY: number } | null;
  onClose: () => void;
  /** A page in Trash. */
  readOnly?: boolean;
  /** The comment of a `?comment=` link. */
  commentId?: CommentId;
}

const isOpen = (thread: Thread): boolean =>
  thread.resolvedAt === null && (thread.comments.length === 0 || thread.comments.some((c) => c.deletedAt === null));

/** The text column (the editor without its side padding) and the left edge of the highlighted block, or of the text. */
function columnAt(highlight: Element | null, lineY: number): { columnRight: number; blockLeft: number } | null {
  const editor = highlight?.closest(".bn-editor") ?? editorAt(lineY);
  if (!editor) return null;
  const style = getComputedStyle(editor);
  const rect = editor.getBoundingClientRect();
  const block = highlight?.closest("[data-id]") ?? highlight;
  return {
    columnRight: rect.right - (parseFloat(style.paddingRight) || 0),
    blockLeft: block ? block.getBoundingClientRect().left : rect.left + (parseFloat(style.paddingLeft) || 0),
  };
}

/** The margin icon of these threads: the one centred on the anchor's line with their count. */
function isOwnIcon(target: Element, line: { centerY: number } | null, count: number): boolean {
  const icon = target.closest(".comment-badges__badge");
  if (!icon || !line || icon.getAttribute("data-comment-count") !== String(count)) return false;
  const rect = icon.getBoundingClientRect();
  return Math.abs((rect.top + rect.bottom) / 2 - line.centerY) <= 3;
}

/**
 * Opened from the margin icon or a link, the popover takes the focus, so the keyboard can reach its controls.
 * A press on a highlight left it in the editor, and the caret stays there.
 */
function useTakeFocus(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    if (document.activeElement?.closest(".bn-editor")) return;
    ref.current?.focus({ preventScroll: true });
  }, [ref]);
}

/** Closes once none of its threads is left: resolved, deleted or gone. */
function useCloseWhenEmpty(pageId: PageId, count: number, onClose: () => void): void {
  const loaded = useCommentsStore((s) => s.pageId === pageId && !s.loading);
  const had = useRef(false);
  useEffect(() => {
    if (count > 0) had.current = true;
    else if (had.current || loaded) onClose();
  }, [count, loaded, onClose]);
}

interface ListProps {
  threads: readonly Thread[];
  shared: SharedThreadProps;
  quotes: ThreadQuotes["quotes"];
  view: Pick<ThreadPopoverProps, "readOnly" | "commentId">;
}

/** Several threads each say which text they are about. */
function ThreadStack({ threads, shared, quotes, view }: ListProps) {
  return threads.map((thread) => (
    <div key={clientKey(thread.id)} className="thread-popover__item">
      {threads.length > 1 && quotes[thread.id] !== undefined ? <p className="thread-popover__quote">{quotes[thread.id]}</p> : null}
      <ThreadView {...shared} thread={thread} readOnly={view.readOnly} flashCommentId={view.commentId} />
    </div>
  ));
}

/** The desktop card: beside the line, closed by Escape, an outside press or its icon. */
function PopoverCard({ list, popover }: { list: ThreadSheetProps["list"]; popover: ThreadPopoverProps }) {
  const { pageId, threadIds, getAnchorRect, onClose, readOnly, commentId } = popover;
  const ref = useRef<HTMLDivElement>(null);
  const restoreFocus = useReturnFocus();
  useTakeFocus(ref);

  usePlacement(ref, (view) => {
    const line = getAnchorRect();
    if (!line) return null;
    const column = columnAt(highlightOf(threadIds), line.centerY) ?? { columnRight: view.width, blockLeft: 0 };
    const box: Box = { top: line.top, bottom: line.bottom, left: 0, right: 0 };
    return threadSpot({ line: box, ...column }, view);
  });
  const onKeyDown = useDismiss(ref, {
    onOutside: onClose,
    onEscape: () => {
      restoreFocus();
      onClose();
    },
    isTrigger: (target) => isOwnIcon(target, getAnchorRect(), threadIds.length),
  });
  // A page loading its threads for the first time has nothing to show yet.
  const loadedPage = commentsStore.getState().pageId === pageId;

  return createPortal(
    <div ref={ref} className="thread-popover" role="dialog" aria-label="Comments" data-testid="thread-popover" tabIndex={-1} onKeyDown={onKeyDown}>
      {loadedPage ? <ThreadStack threads={list.threads} shared={list.shared} quotes={list.quotes} view={{ readOnly, commentId }} /> : null}
    </div>,
    document.body,
  );
}

export function ThreadPopover(props: ThreadPopoverProps) {
  const { pageId, threadIds, getAnchorRect, onClose, readOnly, commentId } = props;
  const mobile = useIsMobile();
  const { threads, shared } = useThreadData(pageId);
  const shown = threadIds.flatMap((id) => threads.filter((t) => t.id === id && isOpen(t)));
  const { quotes } = useThreadQuotes(shown);
  useCloseWhenEmpty(pageId, shown.length, onClose);
  const list = { threads: shown, shared, quotes };
  if (!mobile) return <PopoverCard list={list} popover={props} />;
  // The sheet waits for its threads: an empty one would flash.
  if (shown.length === 0) return null;
  return <ThreadSheet list={list} threadIds={threadIds} getAnchorRect={getAnchorRect} onClose={onClose} view={{ readOnly, commentId }} />;
}
