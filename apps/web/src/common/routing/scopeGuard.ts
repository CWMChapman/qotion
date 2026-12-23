import { onNavigate, navigate } from "./router.ts";
import { read, write } from "./navDepth.ts";

/** The account index and workspace slug carried by a `/u/:n/w/:slug` URL. */
export interface UrlScope {
  account: number;
  slug: string;
}

const SCOPE_PREFIX = /^\/u\/(\d+)\/w\/([^/?#]+)/;

function decodeSlug(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** The scope of a pathname, or `null` for URLs outside a workspace (`/`, `/sign-in`, `/invite/...`). */
export function scopeOf(pathname: string): UrlScope | null {
  const match = SCOPE_PREFIX.exec(pathname);
  if (match === null) return null;
  const account = match[1];
  const slug = match[2];
  if (account === undefined || slug === undefined) return null;
  return { account: Number(account), slug: decodeSlug(slug) };
}

function sameScope(a: UrlScope | null, b: UrlScope | null): boolean {
  if (a === null || b === null) return a === b;
  return a.account === b.account && a.slug === b.slug;
}

export function scopeHome(scope: UrlScope): string {
  return `/u/${scope.account}/w/${encodeURIComponent(scope.slug)}`;
}

/** The router key of the entry Back would land on, or "initial" when it has none. */
function entryKey(state: unknown): string {
  if (typeof state === "object" && state !== null && "key" in state && typeof state.key === "string") return state.key;
  return "initial";
}

/**
 * Keeps Back inside the current workspace/account: a pop to a foreign scope is swallowed and skipped (or replaced
 * with the scope's home when nothing is behind it). Install before React renders, so it runs after the overlay
 * capture listener and before the router's `popstate` listener (team-notes ADR: Back guard).
 */
export function installScopeGuard(win: Window = window): () => void {
  let current = scopeOf(win.location.pathname);

  const onPop = (event: PopStateEvent): void => {
    const target = scopeOf(win.location.pathname);
    // URLs outside a workspace pass through and leave the scope as it was.
    if (target === null) return;
    if (sameScope(target, current)) {
      current = target;
      return;
    }
    // No scope to fall back to: the entry renders normally and becomes the scope.
    if (current === null) {
      current = target;
      return;
    }
    event.stopImmediatePropagation();
    const key = entryKey(win.history.state);
    const depth = key === "initial" ? 0 : (read().byKey[key] ?? 0);
    if (depth > 0) {
      win.history.back();
      return;
    }
    // The router still holds the entry we left; the replaced one is the first in-app entry, so no in-app Back.
    write({ ...read(), current: 0 });
    navigate(scopeHome(current), { replace: true });
  };

  const onNav = (): void => {
    const next = scopeOf(win.location.pathname);
    if (next !== null) current = next;
  };

  win.addEventListener("popstate", onPop);
  const offNavigate = onNavigate(onNav);
  return () => {
    win.removeEventListener("popstate", onPop);
    offNavigate();
  };
}
