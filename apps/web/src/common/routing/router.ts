// Own History router over a route registry. No router dependency.
import { createContext, createElement, useContext, useMemo, useState, useSyncExternalStore } from "react";
import type { ReactElement, ReactNode } from "react";
import { randomUuid } from "../id/randomUuid.ts";

export interface RouteMatch {
  pathname: string;
  params: Record<string, string>;
  query: URLSearchParams;
}

export interface RouteEntry {
  id: string;
  pattern: string;
  render: (match: RouteMatch) => ReactNode;
  crumbs?: (match: RouteMatch) => ReactNode;
}

export interface RouterLocation {
  pathname: string;
  search: string;
}

export type NavigationAction = "push" | "pop" | "replace";

/** The current location plus the identity of its history entry. */
export interface LocationSnapshot extends RouterLocation {
  key: string;
  action: NavigationAction;
}

const NAVIGATE_EVENT = "tn:navigate";
const BEFORE_NAVIGATE_EVENT = "tn:before-navigate";
/** Key of an entry the router did not write (the first load). */
const INITIAL_KEY = "initial";

function segments(path: string): string[] {
  const trimmed = path.replace(/\/+$/, "") || "/";
  if (trimmed === "/") return [];
  return trimmed.replace(/^\//, "").split("/");
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** Matches one pattern (`/u/:n/w/:slug`) against a pathname; trailing slashes are tolerated. */
export function matchPattern(pattern: string, pathname: string): Record<string, string> | null {
  const patternSegments = segments(pattern);
  const pathSegments = segments(pathname);
  if (patternSegments.length !== pathSegments.length) return null;
  const params: Record<string, string> = {};
  for (const [index, segment] of patternSegments.entries()) {
    const actual = pathSegments[index];
    if (actual === undefined) return null;
    if (segment.startsWith(":")) {
      params[segment.slice(1)] = decodeSegment(actual);
    } else if (segment !== actual) {
      return null;
    }
  }
  return params;
}

/** First matching entry wins (registry order). */
export function matchRoutes(
  entries: readonly RouteEntry[],
  location: RouterLocation,
): { entry: RouteEntry; match: RouteMatch } | null {
  const query = new URLSearchParams(location.search);
  for (const entry of entries) {
    const params = matchPattern(entry.pattern, location.pathname);
    if (params !== null) return { entry, match: { pathname: location.pathname, params, query } };
  }
  return null;
}

export function navigate(to: string, opts?: { replace?: boolean }): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(BEFORE_NAVIGATE_EVENT));
  lastAction = opts?.replace === true ? "replace" : "push";
  const state = { key: randomUuid() };
  if (lastAction === "replace") window.history.replaceState(state, "", to);
  else window.history.pushState(state, "", to);
  window.dispatchEvent(new Event(NAVIGATE_EVENT));
}

/** Runs while the old URL and content are still in place. */
export function onBeforeNavigate(listener: () => void): () => void {
  window.addEventListener(BEFORE_NAVIGATE_EVENT, listener);
  return () => window.removeEventListener(BEFORE_NAVIGATE_EVENT, listener);
}

/** Runs after every programmatic navigation (not on Back); the scope guard follows the URL this way. */
export function onNavigate(listener: () => void): () => void {
  window.addEventListener(NAVIGATE_EVENT, listener);
  return () => window.removeEventListener(NAVIGATE_EVENT, listener);
}

let cachedLocation: LocationSnapshot | null = null;
let lastAction: NavigationAction = "push";

function readLocation(): LocationSnapshot {
  const state: unknown = window.history.state;
  const key =
    typeof state === "object" && state !== null && "key" in state && typeof state.key === "string"
      ? state.key
      : INITIAL_KEY;
  return { pathname: window.location.pathname, search: window.location.search, key, action: lastAction };
}

export function getLocationSnapshot(): LocationSnapshot {
  if (cachedLocation === null) cachedLocation = readLocation();
  return cachedLocation;
}

/**
 * Re-reads the URL into the cache only when it actually changed. Runs at subscribe time because a
 * child effect can navigate before the parent subscribes, and that navigation event is then missed.
 */
function refreshCachedLocation(): void {
  const next = readLocation();
  if (cachedLocation === null || next.pathname !== cachedLocation.pathname || next.search !== cachedLocation.search) {
    cachedLocation = next;
  }
}

export function subscribeToLocation(onChange: () => void): () => void {
  refreshCachedLocation();
  const handler = () => {
    cachedLocation = readLocation();
    onChange();
  };
  const onPop = () => {
    lastAction = "pop";
    handler();
  };
  window.addEventListener(NAVIGATE_EVENT, handler);
  window.addEventListener("popstate", onPop);
  return () => {
    window.removeEventListener(NAVIGATE_EVENT, handler);
    window.removeEventListener("popstate", onPop);
  };
}

const OverrideContext = createContext<LocationSnapshot | null>(null);

function useActualLocation(): LocationSnapshot {
  return useSyncExternalStore(subscribeToLocation, getLocationSnapshot, getLocationSnapshot);
}

export function useLocation(): LocationSnapshot {
  const override = useContext(OverrideContext);
  const actual = useActualLocation();
  return override ?? actual;
}

/**
 * Makes `useLocation` below return `location` instead of the URL (a page kept under a modal that has
 * its own URL); `null` passes the URL through. The tree is the same either way, so nothing remounts.
 */
export function LocationOverride(props: { location: RouterLocation | null; children: ReactNode }): ReactElement {
  const { location, children } = props;
  const actual = useActualLocation();
  const [last, setLast] = useState(actual);
  if (location === null && last !== actual) setLast(actual);
  const pathname = location?.pathname;
  const search = location?.search;
  const value = useMemo<LocationSnapshot | null>(() => {
    if (pathname === undefined || search === undefined) return null;
    // The snapshot the page already had, so opening the modal does not rerun its effects.
    if (last.pathname === pathname && last.search === search) return last;
    return { pathname, search, key: `held:${pathname}${search}`, action: "replace" };
  }, [pathname, search, last]);
  return createElement(OverrideContext.Provider, { value }, children);
}

/** Sets or deletes query parameters, preserving the pathname and the order of untouched keys. */
export function withQuery(to: string, patch: Record<string, string | undefined>): string {
  const queryIndex = to.indexOf("?");
  const pathname = queryIndex === -1 ? to : to.slice(0, queryIndex);
  const search = queryIndex === -1 ? "" : to.slice(queryIndex + 1);
  const params = new URLSearchParams(search);
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) params.delete(key);
    else params.set(key, value);
  }
  const query = params.toString();
  return query === "" ? pathname : `${pathname}?${query}`;
}
