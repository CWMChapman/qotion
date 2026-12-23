import { useEffect, useState, type ReactElement } from "react";
import { type BlockAnchor, CommentId, type PageId, type ThreadId } from "@tn/core/contracts";
import { IconChevronLeft, IconClose } from "../../../common/ui/index.ts";
import { Sheet } from "../../../common/ui/Sheet.tsx";
import { useIsMobile } from "../../../common/layout/useIsMobile.ts";
import { useLocation } from "../../../common/routing/index.ts";
import { CommentsPanel } from "../../comments/index.ts";
import { usePage } from "../useStore.ts";
import "./PageCommentsDrawer.css";

export interface PageCommentsDrawerProps {
  pageId: PageId;
  composeBlockId?: BlockAnchor;
  onComposeBlockDone?: () => void;
  onSelectBlock: (blockId: BlockAnchor) => void;
  onSelectThread?: (threadId: ThreadId) => void;
  onClose: () => void;
}

/** Right-side comments panel (full-screen sheet on mobile, which Back closes) for the open page. */
export function PageCommentsDrawer({
  pageId,
  composeBlockId,
  onComposeBlockDone,
  onSelectBlock,
  onSelectThread,
  onClose,
}: PageCommentsDrawerProps): ReactElement {
  const mobile = useIsMobile();
  const query = new URLSearchParams(useLocation().search);
  const threadId = query.get("thread") ?? undefined;
  const commentId = CommentId.safeParse(query.get("comment")).data;
  const trashed = usePage((s) => s.detail?.page.id === pageId && s.detail.page.trashedAt != null);

  // Read during the first render, before the composer takes focus.
  const [opener] = useState(() => document.activeElement);
  useEffect(
    () => () => {
      // Only when the drawer held the focus: closing it left nothing focused.
      const lost = document.activeElement === null || document.activeElement === document.body;
      if (lost && opener instanceof HTMLElement && opener.isConnected) opener.focus();
    },
    [opener],
  );

  useEffect(() => {
    // The sheet closes itself on Escape.
    if (mobile) return undefined;
    const onKey = (event: KeyboardEvent) => {
      // A composer, mention list or menu that used the key marks it as handled.
      if (event.key === "Escape" && !event.defaultPrevented) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [mobile, onClose]);

  const panel = (
    <CommentsPanel
      pageId={pageId}
      composeBlockId={composeBlockId}
      onComposeBlockDone={onComposeBlockDone}
      onSelectBlock={onSelectBlock}
      onSelectThread={onSelectThread}
      readOnly={trashed}
      // Opening on a phone is for reading first: no keyboard until the box is tapped.
      focus={{ compose: !mobile && threadId === undefined, threadId, commentId }}
      dockComposer={mobile}
    />
  );

  if (mobile) {
    const back = (
      <button type="button" className="sheet__button" aria-label="Close comments" onClick={onClose}>
        <IconChevronLeft size={20} />
      </button>
    );
    return (
      <Sheet open variant="full" title="Comments" start={back} onClose={onClose}>
        <div className="page-comments-drawer page-comments-drawer--sheet" role="region" aria-label="Comments panel">
          {panel}
        </div>
      </Sheet>
    );
  }

  return (
    <div className="page-comments-drawer" role="region" aria-label="Comments panel">
      <div className="page-comments-drawer__header">
        <h2 className="page-comments-drawer__title">Comments</h2>
        <button
          type="button"
          className="page-comments-drawer__close"
          aria-label="Close comments"
          onClick={onClose}
        >
          <IconClose size={14} />
        </button>
      </div>
      <div className="page-comments-drawer__body">
        {panel}
      </div>
    </div>
  );
}
