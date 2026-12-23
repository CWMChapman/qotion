import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { ReactElement, ReactNode } from "react";
import { createPortal } from "react-dom";
import type { PageId } from "@tn/core/contracts";
import { useIsMobile } from "../../../common/layout/useIsMobile.ts";
import { IconComment, IconStar } from "../../../common/ui/index.ts";
import { useLocation } from "../../../common/routing/index.ts";
import { useCommentSummary, useOpenThreadCount } from "../../comments/index.ts";
import { sidebarActions, sidebarStore } from "../../sidebar/index.ts";
import { editedLabel } from "./editedLabel.ts";
import { MobileComments } from "./mobileComments.tsx";

interface PageHeaderActionsProps {
  pageId: PageId;
  updatedAt: string;
  commentsOpen: boolean;
  onToggleComments?: () => void;
  actionsSlot?: ReactNode;
  /** A database template cannot be a favorite. */
  template?: boolean;
}

function EditedAt({ updatedAt }: { updatedAt: string }): ReactElement {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return <span className="page-header__edited">{editedLabel(updatedAt, now)}</span>;
}

export function FavoriteStar({ pageId }: { pageId: PageId }): ReactElement {
  const isFavorite = useSyncExternalStore(sidebarStore.subscribe, () =>
    sidebarStore.getState().favorites.some((item) => item.pageId === pageId),
  );
  return (
    <button
      type="button"
      className={`icon-btn${isFavorite ? " page-header__star--active" : ""}`}
      aria-label="Favorite"
      aria-pressed={isFavorite}
      title={isFavorite ? "Remove from Favorites" : "Add to Favorites"}
      onClick={() => void (isFavorite ? sidebarActions.removeFavorite(pageId) : sidebarActions.addFavorite(pageId))}
    >
      <IconStar size={16} />
    </button>
  );
}

function CommentsButton({
  pageId,
  isOpen,
  onToggle,
}: {
  pageId: PageId;
  isOpen: boolean;
  onToggle: () => void;
}): ReactElement {
  const open = useOpenThreadCount(pageId);
  return (
    <button
      type="button"
      className={`page-header__comments${isOpen ? " page-header__comments--active" : ""}`}
      aria-label="Comments"
      aria-pressed={isOpen}
      onClick={onToggle}
    >
      <IconComment size={16} />
      <span className="page-header__comments-label">Comments</span>
      {open > 0 && <span className="page-header__count">{open}</span>}
    </button>
  );
}

/** "Edited", Comments, favorite star and the page menu, shown in the top bar (inline when there is none). Phones get the menu only. */
export function PageHeaderActions({
  pageId,
  updatedAt,
  commentsOpen,
  onToggleComments,
  actionsSlot,
  template = false,
}: PageHeaderActionsProps): ReactElement {
  // The one loader of the page's threads, so the count shows before the panel is opened (database pages too).
  // A peek shows another page's comments and the store holds one page; reload once it closes.
  const peeking = new URLSearchParams(useLocation().search).has("peek");
  useCommentSummary(pageId, !peeking);
  // On a phone the bar only has "…": Favorite is in that menu already, and Comments moves there.
  const mobile = useIsMobile();
  const [target, setTarget] = useState<Element | null>(null);
  // The marker is attached in the same commit as the top bar, so the lookup finds it.
  const findTarget = useCallback((marker: HTMLSpanElement | null) => {
    if (marker !== null) setTarget(marker.ownerDocument.querySelector(".topbar__actions"));
  }, []);
  const actions = (
    <div className="page-header__actions">
      <EditedAt updatedAt={updatedAt} />
      {!mobile && onToggleComments !== undefined && (
        <CommentsButton pageId={pageId} isOpen={commentsOpen} onToggle={onToggleComments} />
      )}
      {!mobile && !template && <FavoriteStar pageId={pageId} />}
      <MobileComments.Provider value={mobile ? (onToggleComments ?? null) : null}>{actionsSlot}</MobileComments.Provider>
    </div>
  );
  return (
    <>
      <span ref={findTarget} hidden />
      {target === null ? (
        <div className="page-header__top">
          <span className="page-header__spacer" />
          {actions}
        </div>
      ) : (
        createPortal(actions, target)
      )}
    </>
  );
}
