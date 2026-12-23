import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { placePopover, scrolledOutOfView, shouldSwallow, swallowNextClick, type PlaceOptions } from "./popoverDom.ts";

interface Anchoring {
  anchor: HTMLElement | null;
  point: { x: number; y: number; height?: number } | null;
  onClose: () => void;
}

/** Keeps the popover next to its anchor through resizes and scrolls; closes once the anchor scrolls away. */
export function usePopoverPlacement(ref: RefObject<HTMLDivElement | null>, { anchor, point, onClose }: Anchoring, options: PlaceOptions): void {
  const close = useRef(onClose);
  useLayoutEffect(() => {
    close.current = onClose;
  });
  const { width, align, placement } = options;

  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null || (anchor === null && point === null)) return;
    const place = (): void => {
      const rect = point !== null ? new DOMRect(point.x, point.y, 0, point.height ?? 0) : anchor?.getBoundingClientRect();
      if (rect !== undefined) placePopover(el, rect, { width, align, placement });
    };
    const onScroll = (event: Event): void => {
      if (event.target instanceof Node && el.contains(event.target)) return;
      if (point === null && anchor !== null && scrolledOutOfView(anchor, event.target)) close.current();
      else place();
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [ref, anchor, point, width, align, placement]);
}

/** Outside press or Escape closes. Focus returns to the trigger when the keyboard drove the popover. */
export function usePopoverDismiss(ref: RefObject<HTMLDivElement | null>, { anchor, onClose }: Anchoring): void {
  // Read during the first render, before any child moves focus into the popover.
  const [returnTo] = useState(() => (document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : anchor));
  const byKeyboard = useRef(false);

  useEffect(() => {
    const onDown = (event: PointerEvent): void => {
      byKeyboard.current = false;
      const target = event.target;
      if (!(target instanceof Node) || anchor?.contains(target) === true) return;
      // A press inside this or any other popover (nested menus) never dismisses.
      if (target instanceof Element && target.closest(".popover") !== null) return;
      if (shouldSwallow(event, target, anchor)) swallowNextClick();
      onClose();
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onClose();
    };
    // Capture phase: a menu stops the keys it handles from bubbling.
    const anyKey = (event: KeyboardEvent): void => {
      byKeyboard.current = event.key === "Escape" || (event.target instanceof Node && ref.current?.contains(event.target) === true);
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", anyKey, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", anyKey, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [ref, anchor, onClose]);

  useLayoutEffect(
    () => () => {
      if (!byKeyboard.current) return;
      // After the popover's nodes are gone: only claim focus if nothing else took it.
      queueMicrotask(() => {
        if (document.activeElement === document.body && returnTo?.isConnected === true) returnTo.focus();
      });
    },
    [returnTo],
  );
}
