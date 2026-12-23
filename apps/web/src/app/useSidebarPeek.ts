import { useEffect, useState } from "react";

const PEEK_MEDIA_QUERY = "(hover: hover) and (min-width: 769px)";
const OPEN_DELAY_MS = 150;
const CLOSE_DELAY_MS = 300;

/** What starts a peek, and what keeps one open (menus and dialogs opened from it are portaled to the body). */
const TRIGGERS = ".sb-peek-zone, .sb-open-btn";
const INSIDE = `${TRIGGERS}, .sidebar, .popover, [role="menu"], [role="dialog"]`;

/** A menu, dialog or rename field opened from the floating sidebar must not lose it underneath. */
function isBusy(): boolean {
  return document.querySelector('.popover, [aria-modal="true"], .sidebar input:focus') !== null;
}

/**
 * Dismissing hides the sidebar, so focus left inside it goes back to the button that opens it.
 * Focus that navigation already moved into the page stays there.
 */
function dismiss(show: (next: boolean) => void): void {
  if (document.activeElement?.closest(".sidebar"))
    document.querySelector<HTMLElement>(".sb-open-btn")?.focus({ preventScroll: true });
  show(false);
}

/**
 * Peek of the collapsed desktop sidebar: hovering the left edge or the » button floats it over the
 * page, and it goes away shortly after the pointer leaves. `closed` is false while it is pinned.
 */
export function useSidebarPeek(closed: boolean): boolean {
  const [peeking, setPeeking] = useState(false);

  useEffect(() => {
    if (!closed) return;
    const media = window.matchMedia(PEEK_MEDIA_QUERY);
    let shown = false;
    let openTimer: number | undefined;
    let closeTimer: number | undefined;
    const show = (next: boolean): void => {
      shown = next;
      setPeeking(next);
    };
    const cancel = (): void => {
      window.clearTimeout(openTimer);
      window.clearTimeout(closeTimer);
      openTimer = closeTimer = undefined;
    };
    // A busy shell only postpones the close: no further pointer event may arrive to restart it.
    const tryClose = (): void => {
      if (isBusy()) {
        closeTimer = window.setTimeout(tryClose, CLOSE_DELAY_MS);
        return;
      }
      closeTimer = undefined;
      dismiss(show);
    };
    const pointerAt = (target: EventTarget | null): void => {
      const el = target instanceof Element ? target : null;
      if (!shown) {
        if (!media.matches || !el?.closest(TRIGGERS)) cancel();
        else openTimer ??= window.setTimeout(() => show(true), OPEN_DELAY_MS);
      } else if (el?.closest(INSIDE)) {
        cancel();
      } else {
        closeTimer ??= window.setTimeout(tryClose, CLOSE_DELAY_MS);
      }
    };
    const onOver = (event: PointerEvent): void => pointerAt(event.target);
    // No related target: the pointer left the window.
    const onOut = (event: PointerEvent): void => {
      if (event.relatedTarget === null) pointerAt(null);
    };
    // The floating sidebar's own « button dismisses it: there is nothing pinned to close.
    const onClick = (event: MouseEvent): void => {
      if (!(event.target instanceof Element) || !event.target.closest(".sb-collapse")) return;
      cancel();
      dismiss(show);
    };
    document.addEventListener("pointerover", onOver);
    document.addEventListener("pointerout", onOut);
    document.addEventListener("click", onClick);
    return () => {
      cancel();
      show(false);
      document.removeEventListener("pointerover", onOver);
      document.removeEventListener("pointerout", onOut);
      document.removeEventListener("click", onClick);
    };
  }, [closed]);

  return peeking;
}
