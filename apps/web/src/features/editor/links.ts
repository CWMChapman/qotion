import { isAllowedHref, isAllowedMediaUrl } from "@tn/core/contracts";

// Render-time allowlist. The server sanitizes what it stores, but a peer or an old document can
// still hand this editor anything, so links and media are checked again where they are drawn. CSP is the backstop.

/** Inert target for media the allowlist refuses: loads nothing and leaks no request. */
export const BLOCKED_MEDIA_URL = "about:blank";

/** BlockNote `links.isValidLink`: its link mark renders an empty `href` when this is false. */
export function isRenderableHref(href: string): boolean {
  return isAllowedHref(href);
}

/** BlockNote `resolveFileUrl`: files and https images pass through, everything else becomes the placeholder.
 *  An empty block has no file yet: null, so no `src` is set at all (about:blank would be a CSP violation). */
export function resolveFileUrl(url: string): Promise<string> | null {
  if (url === "") return null;
  return Promise.resolve(isAllowedMediaUrl(url) ? url : BLOCKED_MEDIA_URL);
}

function disallowedAnchor(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const anchor = target.closest("a[href]");
  return anchor !== null && !isAllowedHref(anchor.getAttribute("href") ?? "");
}

/** Stops activation of a link whose `href` is not allowed (click, middle-click, Enter). Returns the uninstaller. */
export function installLinkGuard(root: HTMLElement): () => void {
  const block = (event: Event): void => {
    if (!disallowedAnchor(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const onKey = (event: KeyboardEvent): void => {
    if (event.key === "Enter") block(event);
  };
  root.addEventListener("click", block, true);
  root.addEventListener("auxclick", block, true);
  root.addEventListener("keydown", onKey, true);
  return () => {
    root.removeEventListener("click", block, true);
    root.removeEventListener("auxclick", block, true);
    root.removeEventListener("keydown", onKey, true);
  };
}

/** An in-app page path for a same-origin `/u/...` link; null for anything the browser should open itself. */
export function appPath(href: string, origin: string): string | null {
  let url: URL;
  try {
    url = new URL(href, origin);
  } catch {
    return null;
  }
  if (url.origin !== origin || !url.pathname.startsWith("/u/")) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

/** A body-text link under the pointer. Anchors that are part of a block's own UI are left to that block. */
function textAnchor(target: EventTarget | null): HTMLAnchorElement | null {
  if (!(target instanceof Element)) return null;
  const anchor = target.closest<HTMLAnchorElement>("a[href]");
  return anchor !== null && anchor.closest(".bn-editor .bn-inline-content") !== null ? anchor : null;
}

const DRAG_PX = 4;

interface Point {
  x: number;
  y: number;
}

/** Cmd/Ctrl-click and middle-click always ask for a new tab. */
function wantsNewTab(event: MouseEvent): boolean {
  return event.button === 1 || event.metaKey || event.ctrlKey;
}

/** A primary click that is not the end of a drag or part of a text selection. */
function isPlainClick(event: MouseEvent, down: Point | null): boolean {
  if (event.button !== 0 || event.shiftKey || event.altKey || window.getSelection()?.isCollapsed === false) return false;
  return down === null || Math.hypot(event.clientX - down.x, event.clientY - down.y) <= DRAG_PX;
}

function openLink(event: MouseEvent, down: Point | null, navigate: (path: string) => void): void {
  const anchor = textAnchor(event.target);
  const href = anchor?.getAttribute("href") ?? "";
  if (event.defaultPrevented || anchor === null || href === "" || !isAllowedHref(href)) return;
  const newTab = wantsNewTab(event);
  if (!newTab && !isPlainClick(event, down)) return;
  event.preventDefault();
  const path = newTab ? null : appPath(href, window.location.origin);
  if (path === null) window.open(anchor.href, "_blank", "noopener,noreferrer");
  else navigate(path);
}

/** Opens body links on click: app pages in place, the rest (and Cmd/Ctrl or middle clicks) in a new tab. */
export function installLinkOpen(root: HTMLElement, options: { navigate: (path: string) => void }): () => void {
  let down: Point | null = null;
  const onDown = (event: MouseEvent): void => {
    down = { x: event.clientX, y: event.clientY };
    // ProseMirror would select the whole block on Cmd/Ctrl-click, and the next plain click would not open.
    if (wantsNewTab(event) && textAnchor(event.target) !== null) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  const open = (event: MouseEvent): void => openLink(event, down, options.navigate);
  const onAux = (event: MouseEvent): void => {
    if (event.button === 1) open(event);
  };
  root.addEventListener("mousedown", onDown, true);
  root.addEventListener("click", open);
  root.addEventListener("auxclick", onAux);
  return () => {
    root.removeEventListener("mousedown", onDown, true);
    root.removeEventListener("click", open);
    root.removeEventListener("auxclick", onAux);
  };
}
