import { useEffect, useLayoutEffect, useRef } from "react";
import { onBeforeNavigate } from "../routing/index.ts";

/** Return true to stay open (one level was consumed); the overlay's history entry is pushed again. */
type OnBack = () => boolean | void;

interface Overlay {
  id: number;
  href: string;
  onBack: OnBack;
}

interface Host {
  stack: Overlay[];
  /** An entry whose overlay was closed from the UI and which has not been given back yet. */
  releasing: number | null;
  /** `popstate` events still to come from our own traversals. */
  expected: Traversal[];
  /** The app navigated while our `back()` was in flight, so the traversal is about to undo it. */
  navigatedDuringBack: boolean;
  /** Overlays opened while a traversal was in flight: their entries are pushed once it has landed. */
  pendingOpen: Overlay[];
}

interface Traversal {
  /** The entry given back by this `back()`, or returned past by this `forward()`. */
  id: number;
  /** The URL a `back()` started on; absent for a `forward()` that restores a navigation. */
  href?: string;
}

const hosts = new WeakMap<Window, Host>();
let nextId = 1;

function marker(win: Window): number | undefined {
  const state: unknown = win.history.state;
  return typeof state === "object" && state !== null && "tnOverlay" in state && typeof state.tnOverlay === "number" ? state.tnOverlay : undefined;
}

/** The router's own state is kept, so an overlay entry reads as the same location. */
function stamped(win: Window, id: number): object {
  const state: unknown = win.history.state;
  return { ...(typeof state === "object" ? state : null), tnOverlay: id };
}

function goBack(win: Window, host: Host, id: number): void {
  host.expected.push({ id, href: win.location.href });
  win.history.back();
}

function goForward(win: Window, host: Host, id: number): void {
  host.navigatedDuringBack = false;
  host.expected.push({ id });
  win.history.forward();
}

function push(win: Window, host: Host, overlay: Omit<Overlay, "href">): void {
  win.history.pushState(stamped(win, overlay.id), "");
  host.stack.push({ ...overlay, href: win.location.href });
}

/** The popstate of one of our own traversals. */
function onOwnPop(win: Window, host: Host, { own, event }: { own: Traversal; event: Event }): void {
  if (host.navigatedDuringBack || own.href === undefined) {
    // The router already shows the navigated page: only history has to get back to it. Browsers differ in
    // where the `back()` lands, so step forward until past the closed overlay's own entry.
    event.stopImmediatePropagation();
    if (host.navigatedDuringBack || marker(win) === own.id) goForward(win, host, own.id);
  } else if (win.location.href === own.href) {
    event.stopImmediatePropagation();
  }
  if (host.expected.length === 0) for (const overlay of host.pendingOpen.splice(0)) push(win, host, overlay);
}

function onPop(win: Window, host: Host, event: Event): void {
  // A pop that stays on the same URL is only about overlays: the router and others must not react.
  const hide = (href: string): void => {
    if (win.location.href === href) event.stopImmediatePropagation();
  };
  const own = host.expected.shift();
  if (own !== undefined) return onOwnPop(win, host, { own, event });
  const at = marker(win);
  const top = host.stack.at(-1);
  if (top !== undefined && at !== top.id) {
    hide(top.href);
    if (top.onBack() === true) win.history.pushState(stamped(win, top.id), "");
    else host.stack = host.stack.filter((o) => o !== top);
    return;
  }
  // The entry of an overlay that closed by navigating away: skip it, or Back would seem to do nothing.
  if (at !== undefined && !host.stack.some((o) => o.id === at)) goBack(win, host, at);
}

function hostOf(win: Window): Host {
  let host = hosts.get(win);
  if (host === undefined) {
    const created: Host = { stack: [], releasing: null, expected: [], navigatedDuringBack: false, pendingOpen: [] };
    // Registered before any other `popstate` listener (see below), so it can keep an event from them.
    win.addEventListener("popstate", (event) => onPop(win, created, event), true);
    // The router only announces navigations of the real window.
    if (typeof window !== "undefined" && win === window) {
      onBeforeNavigate(() => {
        created.navigatedDuringBack = created.expected.length > 0;
      });
    }
    hosts.set(win, created);
    host = created;
  }
  return host;
}

// At load, not at first open: on `window` itself, listeners can run in the order they were added.
if (typeof window !== "undefined") hostOf(window);

/** Pushes a history entry for an overlay; the returned function releases it when the UI closes it. */
export function openOverlay(onBack: OnBack, win: Window = window): () => void {
  const host = hostOf(win);
  const id = nextId++;
  if (host.releasing !== null && marker(win) === host.releasing) {
    win.history.replaceState(stamped(win, id), "");
    host.stack.push({ id, href: win.location.href, onBack });
  } else if (host.expected.length > 0) {
    // An entry pushed now would be the one the traversal in flight leaves.
    host.pendingOpen.push({ id, href: "", onBack });
  } else {
    push(win, host, { id, onBack });
  }
  host.releasing = null;

  return () => {
    host.pendingOpen = host.pendingOpen.filter((o) => o.id !== id);
    if (!host.stack.some((o) => o.id === id)) return;
    host.stack = host.stack.filter((o) => o.id !== id);
    if (marker(win) !== id) return;
    // Deferred: an overlay opened in the same tick takes this entry over instead.
    host.releasing = id;
    queueMicrotask(() => {
      if (host.releasing !== id) return;
      host.releasing = null;
      if (marker(win) === id) goBack(win, host, id);
    });
  };
}

const RELEASE_STEP_MS = 10;
const RELEASE_LIMIT_MS = 1_000;

/** Resolves once no overlay's history entry is current, so that a `replace` replaces the page's own. Gives up after a second. */
export async function overlayReleased(win: Window = window): Promise<void> {
  for (let waited = 0; marker(win) !== undefined && waited < RELEASE_LIMIT_MS; waited += RELEASE_STEP_MS) {
    await new Promise((resolve) => setTimeout(resolve, RELEASE_STEP_MS));
  }
}

/** While `open`, the browser's Back closes the overlay instead of leaving the page. Nested overlays close top first. */
export function useBackToClose(open: boolean, onBack: OnBack): void {
  const latest = useRef(onBack);
  useLayoutEffect(() => {
    latest.current = onBack;
  });
  useEffect(() => {
    if (!open) return;
    return openOverlay(() => latest.current());
  }, [open]);
}
