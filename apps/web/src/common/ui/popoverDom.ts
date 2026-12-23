/** DOM helpers for Popover: placement, outside-press handling and focus return. */

export interface PlaceOptions {
  width: number;
  align: "start" | "end";
  placement: "below" | "over" | "side";
}

/** Writes the popover's position and size straight onto its node, so measuring never re-renders. */
export function placePopover(el: HTMLElement, rect: DOMRect, { width, align, placement }: PlaceOptions): void {
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const wanted = placement === "over" ? Math.max(width, rect.width) : width;
  const w = Math.min(wanted, viewportWidth - 16);
  const edge = align === "end" ? rect.right - w : rect.left;
  const left = Math.max(8, Math.min(edge, viewportWidth - w - 8));
  const h = el.offsetHeight > 0 ? el.offsetHeight : 300;
  let top: number;
  let maxHeight: number;
  if (placement === "side") {
    const right = rect.right + 4;
    const beside = right + w <= viewportWidth - 8 ? right : Math.max(8, rect.left - w - 4);
    top = Math.max(8, Math.min(rect.top, viewportHeight - h - 8));
    el.style.width = `${w}px`;
    el.style.left = `${beside}px`;
    el.style.top = `${top}px`;
    el.style.maxHeight = `${Math.max(160, viewportHeight - top - 8)}px`;
    return;
  }
  if (placement === "over") {
    top = Math.max(8, Math.min(rect.top, viewportHeight - el.offsetHeight - 8));
    maxHeight = viewportHeight - top - 8;
  } else {
    const below = viewportHeight - rect.bottom - 12;
    top = below < Math.min(h, 240) && rect.top > below ? Math.max(8, rect.top - Math.min(h, rect.top - 16) - 4) : rect.bottom + 4;
    maxHeight = top > rect.top ? viewportHeight - top - 12 : rect.top - 12;
  }
  el.style.width = `${w}px`;
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
  el.style.maxHeight = `${Math.max(160, maxHeight)}px`;
}

/** True when scrolling `scroller` has moved `anchor` completely out of what is visible. */
export function scrolledOutOfView(anchor: HTMLElement, scroller: EventTarget | null): boolean {
  const isElement = scroller instanceof Element;
  if (isElement && !scroller.contains(anchor)) return false;
  const rect = anchor.getBoundingClientRect();
  const clip = isElement && scroller !== document.documentElement ? scroller.getBoundingClientRect() : null;
  const top = Math.max(0, clip?.top ?? 0);
  const bottom = Math.min(window.innerHeight, clip?.bottom ?? window.innerHeight);
  return rect.bottom < top || rect.top > bottom;
}

/**
 * Whether the click that follows an outside press should be eaten, so dismissing a popover does not also
 * activate what is underneath. Toasts and dialogs stacked over the anchor keep their clicks.
 */
export function shouldSwallow(event: PointerEvent, target: Node, anchor: HTMLElement | null): boolean {
  if (event.button > 0 || !(target instanceof Element)) return false;
  if (target.closest(".toaster") !== null) return false;
  const dialog = target.closest("[role='dialog'], [role='alertdialog'], [aria-modal='true']");
  return dialog === null || (anchor !== null && dialog.contains(anchor));
}

/** One-shot: cancels the click belonging to the press now in progress. */
export function swallowNextClick(): void {
  const cleanup = (): void => {
    window.removeEventListener("click", onClick, true);
    window.removeEventListener("pointerdown", cleanup, true);
    window.removeEventListener("pointercancel", cleanup, true);
    window.removeEventListener("pointerup", onUp, true);
  };
  const onClick = (event: MouseEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    cleanup();
  };
  // A drag ends without a click; the click of a normal press is dispatched before this timer runs.
  const onUp = (): void => void window.setTimeout(cleanup, 0);
  window.addEventListener("click", onClick, true);
  window.addEventListener("pointerdown", cleanup, true);
  window.addEventListener("pointercancel", cleanup, true);
  window.addEventListener("pointerup", onUp, true);
}
