export const FOCUS_CLASS = "block-focus-highlight";
export const FOCUS_HIGHLIGHT_MS = 2_000;
export const OVERLAY_TRACK_MS = 50;

export interface HighlightOptions {
  className?: string;
  /** Removes the overlay after this long; without it the overlay stays until the returned function is called. */
  ms?: number;
}

/**
 * Highlights a block with an overlay that sits outside the editor DOM. Adding a class to a
 * ProseMirror-managed element makes the editor re-render that node view, which swaps the element and
 * drops the class (and, if re-applied from an observer, ping-pongs forever), so the highlight never
 * touches the editor's own nodes. The overlay follows the block's current element.
 * Returns a function that removes it.
 */
export function highlightOverlay(
  findElement: () => HTMLElement | undefined,
  { className = FOCUS_CLASS, ms }: HighlightOptions = {},
): () => void {
  const overlay = document.createElement("div");
  overlay.className = className;
  overlay.setAttribute("aria-hidden", "true");
  const place = (): void => {
    const element = findElement();
    if (element === undefined) {
      overlay.style.display = "none";
      return;
    }
    const rect = element.getBoundingClientRect();
    overlay.style.display = "";
    overlay.style.top = `${rect.top}px`;
    overlay.style.left = `${rect.left}px`;
    overlay.style.width = `${rect.width}px`;
    overlay.style.height = `${rect.height}px`;
  };
  place();
  document.body.appendChild(overlay);
  const tracker = window.setInterval(place, OVERLAY_TRACK_MS);
  const stop = (): void => {
    window.clearInterval(tracker);
    window.clearTimeout(expiry);
    overlay.remove();
  };
  const expiry = ms === undefined ? undefined : window.setTimeout(stop, ms);
  return stop;
}
