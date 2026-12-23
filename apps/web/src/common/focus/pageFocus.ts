// A jump by keyboard (Cmd+K) asks for the caret on the page it opens; the page header takes the request.

/** A request nobody took (page already open, read-only) must not move the caret on a later visit. */
const TTL_MS = 3000;

let wanted: { pageId: string; until: number } | null = null;

export function requestPageFocus(pageId: string): void {
  wanted = { pageId, until: Date.now() + TTL_MS };
}

/** True once for the page the focus was asked for, while the request is fresh. */
export function takePageFocus(pageId: string): boolean {
  if (wanted?.pageId !== pageId) return false;
  const fresh = Date.now() <= wanted.until;
  wanted = null;
  return fresh;
}
