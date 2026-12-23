import { useRef } from "react";
import type { ReactElement, ReactNode } from "react";
import { useIsMobile } from "../common/layout/useIsMobile.ts";
import { useLocation } from "../common/routing/index.ts";
import "./AppShell.css";
import { ErrorBoundary } from "./ErrorBoundary.tsx";
import { useScrollRestore } from "./useScrollRestore.ts";
import { useSidebarPeek } from "./useSidebarPeek.ts";

interface AppShellProps {
  sidebarOpen: boolean;
  peekOpen: boolean;
  onCloseSidebar: () => void;
  sidebar: ReactNode;
  topbar: ReactNode;
  overlays?: ReactNode;
  children: ReactNode;
}

/** Top-level workspace layout: collapsible sidebar, main column with top bar, and overlay slot. */
export function AppShell({
  sidebarOpen,
  peekOpen,
  onCloseSidebar,
  sidebar,
  topbar,
  overlays,
  children,
}: AppShellProps): ReactElement {
  const { pathname } = useLocation();
  const scrollerRef = useRef<HTMLDivElement>(null);
  // The open drawer is modal on a phone.
  const modalDrawer = useIsMobile() && sidebarOpen;
  const sidebarPeek = useSidebarPeek(!sidebarOpen);
  // The scroller outlives navigation: a new page starts at the top, Back restores the position.
  useScrollRestore(scrollerRef);
  return (
    <div className={`app ${sidebarOpen ? "sb-open" : "sb-closed"} ${peekOpen ? "peek-open" : ""} ${sidebarPeek ? "sb-peek" : ""}`}>
      {sidebarOpen && <div className="sb-backdrop" onClick={onCloseSidebar} />}
      {!sidebarOpen && <div className="sb-peek-zone" aria-hidden="true" />}
      {sidebar}
      <main className="main" inert={modalDrawer}>
        {topbar}
        <div className="scroller" ref={scrollerRef}>
          <ErrorBoundary resetKey={pathname}>{children}</ErrorBoundary>
        </div>
      </main>
      {overlays}
    </div>
  );
}
