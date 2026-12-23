/** DOM helpers for Sheet: body scroll lock and the exit animation. */

let locks = 0;
let previousOverflow = "";

export function lockScroll(): () => void {
  const { style } = document.documentElement;
  if (locks++ === 0) {
    previousOverflow = style.overflow;
    style.overflow = "hidden";
  }
  return () => {
    if (--locks === 0) style.overflow = previousOverflow;
  };
}

/** Longer than the longest exit animation, for when `animationend` never fires. */
const LEAVE_FALLBACK_MS = 300;

/**
 * A caller closes a sheet by unmounting it, so the exit animates an inert copy. Call while `node` is still in
 * the document; nothing is shown if it stays there or another sheet takes its place.
 */
export function leaveGhost(node: HTMLElement): void {
  const ghost = node.cloneNode(true);
  if (!(ghost instanceof HTMLElement)) return;
  queueMicrotask(() => {
    if (node.isConnected || document.querySelector(".sheet-root:not(.sheet-root--leaving)") !== null) return;
    ghost.classList.add("sheet-root--leaving");
    ghost.removeAttribute("role");
    ghost.removeAttribute("aria-modal");
    ghost.setAttribute("aria-hidden", "true");
    ghost.inert = true;
    document.body.append(ghost);
    const remove = (): void => ghost.remove();
    ghost.querySelector(".sheet")?.addEventListener("animationend", (event) => {
      if (event.target === event.currentTarget) remove();
    });
    window.setTimeout(remove, LEAVE_FALLBACK_MS);
  });
}
