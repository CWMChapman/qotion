import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "../common/routing/index.ts";
import { useBackToClose } from "../common/ui/useBackToClose.ts";
import { useDrawerGestures } from "./useDrawerGestures.ts";

const STORAGE_PREFIX = "tn:v1:sidebar-open:";

function readStored(account: string | undefined): boolean | null {
  if (account === undefined) return null;
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${account}`);
    return raw === null ? null : raw !== "false";
  } catch {
    return null;
  }
}

function writeStored(account: string | undefined, open: boolean): void {
  if (account === undefined) return;
  try {
    window.localStorage.setItem(`${STORAGE_PREFIX}${account}`, String(open));
  } catch {
    // Storage can be full or blocked; the sidebar still toggles for this visit.
  }
}

export interface SidebarOpenState {
  sidebarOpen: boolean;
  toggleSidebar: () => void;
  closeSidebar: () => void;
  closeSidebarOnMobile: () => void;
}

/**
 * Sidebar visibility. The desktop choice persists per account in localStorage; on mobile the sidebar
 * is a drawer that starts closed, is never persisted and closes on navigation, Escape, a swipe or Back.
 */
export function useSidebarOpen(isMobile: boolean, account: string | undefined): SidebarOpenState {
  const [override, setOverride] = useState<{ mobile: boolean; open: boolean } | null>(null);
  const stored = isMobile ? null : readStored(account);
  const sidebarOpen = override !== null && override.mobile === isMobile ? override.open : (stored ?? !isMobile);

  const setOpen = useCallback(
    (open: boolean) => {
      if (!isMobile) writeStored(account, open);
      setOverride({ mobile: isMobile, open });
    },
    [isMobile, account],
  );
  // Any navigation closes the drawer. Adjusted during render, so the new page never paints under it.
  const { pathname, search } = useLocation();
  const url = `${pathname}${search}`;
  const [seenUrl, setSeenUrl] = useState(url);
  if (seenUrl !== url) {
    setSeenUrl(url);
    if (isMobile && sidebarOpen) setOverride({ mobile: true, open: false });
  }

  const toggleSidebar = useCallback(() => setOpen(!sidebarOpen), [setOpen, sidebarOpen]);
  const closeSidebar = useCallback(() => setOpen(false), [setOpen]);
  const closeSidebarOnMobile = useCallback(() => {
    if (isMobile) setOpen(false);
  }, [isMobile, setOpen]);

  const drawerOpen = isMobile && sidebarOpen;
  const wasDrawerOpen = useRef(drawerOpen);
  useEffect(() => {
    const wasOpen = wasDrawerOpen.current;
    wasDrawerOpen.current = drawerOpen;
    if (drawerOpen) document.querySelector<HTMLElement>(".sidebar :is(button, a[href])")?.focus({ preventScroll: true });
    // Closing hides the drawer, so focus left inside it goes back to the button that opens it.
    else if (wasOpen && document.activeElement?.closest(".sidebar"))
      document.querySelector<HTMLElement>(".sb-open-btn")?.focus({ preventScroll: true });
  }, [drawerOpen]);
  const openSidebar = useCallback(() => setOpen(true), [setOpen]);
  useDrawerGestures(drawerOpen, closeSidebar, isMobile ? openSidebar : undefined);
  useBackToClose(drawerOpen, closeSidebar);

  return { sidebarOpen, toggleSidebar, closeSidebar, closeSidebarOnMobile };
}
