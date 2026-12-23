// The composer of a new inline comment, under the selected text. The draft highlight is the
// host's `draftAnchor`: it lives exactly as long as this popover, which `onClose` ends.
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { CommentBody, PageId, ThreadAnchorInput, ThreadId } from "@tn/core/contracts";
import { quoteForDisplay } from "@tn/core/domain";
import { useIsMobile } from "../../../common/layout/useIsMobile.ts";
import { Sheet } from "../../../common/ui/Sheet.tsx";
import { clientKey } from "../clientKeys.ts";
import { useThreadData } from "../threadProps.ts";
import { commentsStore, useCommentsStore } from "../useStore.ts";
import { Composer } from "./Composer.tsx";
import { clearDraft } from "./drafts.ts";
import { type Box, composerSpot, useDismiss, usePlacement, useReturnFocus } from "./popoverBehaviour.ts";
import { highlightOf, useRevealAboveSheet } from "./sheetAnchor.ts";
import "./Popovers.css";

export interface InlineComposerPopoverProps {
  pageId: PageId;
  /** A range or block anchor. */
  anchor: Extract<ThreadAnchorInput, { kind: "block" | "range" }>;
  /** Posted or cancelled: the host drops the draft anchor. */
  onClose: () => void;
  /** Posted on its text: the host shows the new thread's popover where the composer was. */
  onSent?: (threadId: ThreadId, getAnchorRect: () => AnchorBox | null) => void;
}

type AnchorBox = { top: number; bottom: number; centerY: number };

const DRAFT = ".comment-range--draft, .comment-block--draft";

/** The end of the draft highlight; before it is drawn, the end of the DOM selection. */
function draftEnd(fallback: Box | null): Box | null {
  const marks = document.querySelectorAll(DRAFT);
  const rect = marks[marks.length - 1]?.getClientRects()[0];
  return rect ?? fallback;
}

function selectionBox(): Box | null {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return null;
  const rects = selection.getRangeAt(0).getClientRects?.();
  return rects?.[rects.length - 1] ?? null;
}

/** Where the new thread's highlight is; until it is drawn, where the draft ended. */
function threadRect(threadId: ThreadId, drafted: Box | null): () => AnchorBox | null {
  return () => {
    const rect = highlightOf([threadId])?.getClientRects()[0] ?? drafted;
    return rect ? { top: rect.top, bottom: rect.bottom, centerY: (rect.top + rect.bottom) / 2 } : null;
  };
}

/** Sends the comment. Once its text turns out to be deleted, the next send posts it on the page. */
function useSend({ anchor, onClose, onSent }: InlineComposerPopoverProps) {
  const error = useCommentsStore((s) => s.error);
  // Kept here: every refresh of the page's threads clears the store's error.
  const [goneMessage, setGoneMessage] = useState<string | null>(null);
  const textGone = goneMessage !== null;
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    commentsStore.actions.clearError();
    return () => {
      alive.current = false;
    };
  }, []);
  const send = async (body: CommentBody): Promise<boolean> => {
    commentsStore.actions.clearError();
    const drafted = draftEnd(null);
    let shownAs: ThreadId | undefined;
    const onShown = (id: ThreadId): void => {
      shownAs = id;
    };
    const sent = await commentsStore.actions.createThread(textGone ? { body, onShown } : { anchor, body, onShown });
    if (!alive.current) return sent;
    const failed = sent ? null : commentsStore.getState().error;
    if (failed?.code === "ANCHOR_TEXT_GONE") setGoneMessage(failed.message);
    if (!sent) return sent;
    onClose();
    // The saved thread has the server's id by now. A comment moved to the page has no popover.
    const saved = textGone ? undefined : commentsStore.getState().threads.find((t) => clientKey(t.id) === shownAs);
    if (saved) onSent?.(saved.id, threadRect(saved.id, drafted));
    return sent;
  };
  return { send, message: error?.message ?? goneMessage, textGone };
}

interface CardProps {
  anchor: InlineComposerPopoverProps["anchor"];
  /** Where the selection was when the composer opened. */
  selected: Box | null;
  onClose: () => void;
  cancel: () => void;
  children: ReactNode;
}

/** Escape cancels at once, also from a filled box; an open mention list takes it first. */
function escapeCancels(cancel: () => void) {
  return (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== "Escape" || event.nativeEvent.isComposing || event.currentTarget.querySelector("[role='listbox']")) return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
  };
}

function PopoverCard({ selected, onClose, cancel, children }: CardProps) {
  const ref = useRef<HTMLDivElement>(null);
  usePlacement(ref, (view) => {
    const end = draftEnd(selected);
    return end ? composerSpot(end, view) : null;
  });
  const onKeyDown = useDismiss(ref, {
    // Typed text is not thrown away by a stray press.
    onOutside: () => {
      if ((ref.current?.querySelector("textarea")?.value.trim() ?? "") === "") onClose();
    },
    onEscape: cancel,
  });
  return createPortal(
    <div
      ref={ref}
      className="inline-composer"
      role="dialog"
      aria-label="New comment"
      data-testid="inline-composer"
      onKeyDown={onKeyDown}
      onKeyDownCapture={escapeCancels(cancel)}
    >
      {children}
    </div>,
    document.body,
  );
}

/** What the comment is about: the selected words, or the block's text. */
function previewOf(anchor: InlineComposerPopoverProps["anchor"]): string {
  if (anchor.kind === "range") return quoteForDisplay(anchor.quote);
  return document.querySelector(`.bn-editor [data-id="${anchor.blockId}"] .bn-inline-content`)?.textContent ?? "";
}

/** The phone's form: the quote, and the composer above the keyboard. Closing it keeps the text; Cancel drops it. */
function ComposerSheet({ anchor, selected, onClose, cancel, children }: CardProps) {
  const [preview] = useState(() => previewOf(anchor));
  useRevealAboveSheet(() => {
    const end = draftEnd(selected);
    return end ? { centerY: (end.top + end.bottom) / 2, from: document.querySelector(DRAFT) } : null;
  });
  return (
    <Sheet open variant="bottom" title="New comment" onClose={onClose}>
      <div className="inline-composer-sheet" data-testid="inline-composer" onKeyDownCapture={escapeCancels(cancel)}>
        {preview !== "" ? <p className="thread-popover__quote inline-composer-sheet__quote">{preview}</p> : null}
        <div className="inline-composer-sheet__box">{children}</div>
      </div>
    </Sheet>
  );
}

export function InlineComposerPopover(props: InlineComposerPopoverProps) {
  const { pageId, anchor, onClose } = props;
  const mobile = useIsMobile();
  const { shared } = useThreadData(pageId);
  const { send, message, textGone } = useSend(props);
  const [selected] = useState(selectionBox);
  const restoreFocus = useReturnFocus();
  // Every comment starting in this block shares the key: abandoned text must not show up in the next one.
  const draftKey = `${shared.userId}.${pageId}.inline.${anchor.blockId ?? ""}`;
  const cancel = (): void => {
    clearDraft(draftKey);
    restoreFocus();
    onClose();
  };
  const Card = mobile ? ComposerSheet : PopoverCard;

  return (
    <Card anchor={anchor} selected={selected} onClose={onClose} cancel={cancel}>
      <Composer
        placeholder="Add a comment"
        submitLabel={textGone ? "Post on page" : "Comment"}
        start={{ draftKey, autoFocus: true }}
        nameOf={shared.nameOf}
        mentions={shared.mentions}
        onSubmit={send}
        onCancel={cancel}
      />
      {message !== null ? (
        <p className="inline-composer__error" role="alert">
          {message}
        </p>
      ) : null}
    </Card>
  );
}
