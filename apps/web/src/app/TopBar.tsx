import { useEffect, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { setTopBarStartSlot } from "../common/layout/topBarStartSlot.ts";
import { useIsMobile } from "../common/layout/useIsMobile.ts";
import { IconChevronLeft, IconDoubleRight, IconMenu } from "../common/ui/index.ts";
import { useNotificationsStore } from "../features/notifications/index.ts";
import "./TopBar.css";
import { useInAppHistory } from "./useInAppHistory.ts";

interface TopBarProps {
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  crumbs: ReactNode;
}

/** Whether the content under the bar is scrolled. Scroll does not bubble, so listen in the capture phase. */
function useScrolled(): boolean {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = ({ target }: Event): void => {
      if (target instanceof Element && target.classList.contains("scroller")) setScrolled(target.scrollTop > 0);
    };
    document.addEventListener("scroll", onScroll, true);
    return () => document.removeEventListener("scroll", onScroll, true);
  }, []);
  return scrolled;
}

/** Workspace top bar with back and sidebar reopen buttons and breadcrumb slot. */
export function TopBar({ sidebarOpen, onToggleSidebar, crumbs }: TopBarProps): ReactElement {
  const isMobile = useIsMobile();
  const { canGoBack } = useInAppHistory();
  const scrolled = useScrolled();
  // The drawer holds the Inbox on a phone; its button there keeps this count live.
  const unread = useNotificationsStore((state) => state.unreadCount);
  const showDot = isMobile && unread > 0;
  return (
    <header className={scrolled ? "topbar topbar--scrolled" : "topbar"}>
      {/* A page's own control at the start of the bar (a row's "Back to peek"). */}
      <span className="topbar__start" ref={setTopBarStartSlot} />
      {isMobile && canGoBack && (
        <button type="button" className="icon-btn" aria-label="Back" onClick={() => window.history.back()}>
          <IconChevronLeft size={20} />
        </button>
      )}
      {/* On a phone this is the only way into the drawer, so Back does not replace it. */}
      {!sidebarOpen && (
        <button
          type="button"
          className="icon-btn sb-open-btn"
          title="Open sidebar"
          aria-label={showDot ? `Open sidebar, ${unread} unread` : "Open sidebar"}
          onClick={onToggleSidebar}
        >
          <span className="only-desktop">
            <IconDoubleRight size={16} />
          </span>
          <span className="only-mobile">
            <IconMenu size={18} />
          </span>
          {showDot && <span className="sb-open-btn__dot" />}
        </button>
      )}
      <nav className="crumbs" aria-label="Breadcrumb">
        {crumbs}
      </nav>
      <span className="spacer" />
      <div className="topbar__actions" />
    </header>
  );
}
