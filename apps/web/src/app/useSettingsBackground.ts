// What stays under the desktop Settings modal.
import { useEffect, useLayoutEffect, useRef } from "react";
import { activeWorkspace, matchRoutes, onBeforeNavigate, workspacePath } from "../common/routing/index.ts";
import type { RouterLocation } from "../common/routing/index.ts";
import { isSettingsRoute, settingsReturn } from "../features/settings/settingsReturn.ts";
import { isBareRoute } from "./bareRoutes.ts";
import { routes } from "./routes.ts";

function toLocation(href: string): RouterLocation {
  const url = new URL(href, window.location.origin);
  return { pathname: url.pathname, search: url.search };
}

/** The location whose content the shell shows: on desktop Settings, the one it was opened from, else Home. */
export function contentLocation(location: RouterLocation, modal: boolean): RouterLocation {
  const workspace = activeWorkspace(location.pathname);
  if (!modal || workspace === null) return location;
  const stored = settingsReturn.read(workspace);
  if (stored !== null) {
    const target = toLocation(stored);
    const matched = matchRoutes(routes, target);
    if (matched !== null && !isBareRoute(matched.entry.id)) return target;
  }
  return toLocation(workspacePath(workspace));
}

const scroller = (): HTMLElement | null => document.querySelector(".scroller");

/**
 * Opening the modal changes the URL but not the page under it: its scroll position is put back after
 * the shell reacts to the new URL.
 */
function useHoldPage(modal: boolean, pathname: string): void {
  const open = useRef(modal);
  const held = useRef<number | null>(null);

  useEffect(() => {
    // Runs while the page is still on screen, both for in-app navigation and for Back/Forward.
    const hold = (): void => {
      if (!open.current) held.current = scroller()?.scrollTop ?? 0;
    };
    const unsubscribe = onBeforeNavigate(hold);
    window.addEventListener("popstate", hold);
    return () => {
      unsubscribe();
      window.removeEventListener("popstate", hold);
    };
  }, []);

  // A parent's effects run after its children's, so this overrides the shell's.
  useLayoutEffect(() => {
    open.current = modal;
    const el = scroller();
    if (modal && el !== null && held.current !== null) el.scrollTop = held.current;
  }, [modal, pathname]);
}

/** Remembers where Settings was opened from, and says what to render under its desktop modal. */
export function useSettingsBackground(
  location: RouterLocation,
  isMobile: boolean,
): { modal: boolean; content: RouterLocation } {
  const { pathname, search } = location;
  const modal = !isMobile && isSettingsRoute(pathname);
  useEffect(() => {
    settingsReturn.remember(`${pathname}${search}`);
  }, [pathname, search]);
  useHoldPage(modal, pathname);
  return { modal, content: contentLocation(location, modal) };
}
