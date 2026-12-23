// Placement and dismissal shared by the inline composer and the thread popover.
// Anchors are read from the highlight in the page, so they follow scrolling, resizing and edits.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react";
import { swallowNextClick } from "../../../common/ui/popoverDom.ts";

export const POPOVER_WIDTH = 360;
const MIN_FREE = 380;
const EDGE = 8;
/** Room for the margin icon between the text column and the popover. */
const ICON_GAP = 36;

export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface Spot {
  left: number;
  top: number;
  width: number;
  maxHeight: number;
}

interface Frame {
  width: number;
  height: number;
  /** The popover's own height. */
  own: number;
}

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(value, max));

function fit(left: number, top: number, view: Frame): Spot {
  const width = Math.min(POPOVER_WIDTH, view.width - 2 * EDGE);
  const maxHeight = Math.min(480, view.height - 32);
  const own = Math.min(view.own, maxHeight);
  return { width, maxHeight, left: clamp(left, EDGE, view.width - width - EDGE), top: clamp(top, 16, view.height - own - 16) };
}

/** Right of the text column at the line; below the line, at the block's left, when the margin is too narrow. */
export function threadSpot(anchor: { line: Box; columnRight: number; blockLeft: number }, view: Frame): Spot {
  const free = view.width - anchor.columnRight;
  if (free >= MIN_FREE) return fit(anchor.columnRight + Math.min(ICON_GAP, free - POPOVER_WIDTH - EDGE), anchor.line.top - EDGE, view);
  return fit(anchor.blockLeft, anchor.line.bottom + 4, view);
}

/** Below the end of the selection; above it when only that fits. */
export function composerSpot(end: Box, view: Frame): Spot {
  const below = end.bottom + 6;
  const above = end.top - view.own - 6;
  return fit(end.left, below + view.own > view.height - 16 && above >= 16 ? above : below, view);
}

const viewport = (own: number): Frame => ({ width: window.innerWidth, height: window.innerHeight, own });

/** Places the popover after each change that may move its anchor, at most once a frame. */
export function usePlacement(ref: RefObject<HTMLElement | null>, measure: (view: Frame) => Spot | null): void {
  const latest = useRef(measure);
  useLayoutEffect(() => {
    latest.current = measure;
  });
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return undefined;
    let frame = 0;
    const place = (): void => {
      frame = 0;
      const spot = latest.current(viewport(el.offsetHeight));
      // The anchor may be gone for a moment: stay where it was.
      if (spot === null) return;
      Object.assign(el.style, { left: `${spot.left}px`, top: `${spot.top}px`, width: `${spot.width}px`, maxHeight: `${spot.maxHeight}px` });
    };
    const schedule = (): void => {
      frame ||= requestAnimationFrame(place);
    };
    place();
    const content = new MutationObserver((records) => {
      if (records.some((record) => record.target !== el)) schedule();
    });
    content.observe(document.body, { childList: true, subtree: true });
    const size = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(schedule);
    size?.observe(el);
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    return () => {
      cancelAnimationFrame(frame);
      content.disconnect();
      size?.disconnect();
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
    };
  }, [ref]);
}

/** The editor holding the DOM selection. */
function selectedEditor(): HTMLElement | null {
  const node = window.getSelection()?.anchorNode;
  const element = node instanceof Element ? node : node?.parentElement;
  return element?.closest<HTMLElement>(".bn-editor") ?? null;
}

/** What had the focus when the popover opened, to give it back on Escape. */
export function useReturnFocus(): () => void {
  const [target] = useState(() => {
    const active = document.activeElement;
    return active instanceof HTMLElement && active !== document.body ? active : selectedEditor();
  });
  return () => {
    if (target?.isConnected) target.focus({ preventScroll: true });
  };
}

/** Presses on these belong to something stacked over the popover. */
const OVER = ".popover, .toaster, .sheet-root, [role='alertdialog']";

interface Dismiss {
  /** A press outside. */
  onOutside: () => void;
  onEscape: () => void;
  /** The control that opened the popover: pressing it again closes. */
  isTrigger?: (target: Element) => boolean;
}

/**
 * Escape and outside presses. Returns the popover's own `onKeyDown`: it runs before the document listeners of the
 * drawer or peek underneath, which leave a handled Escape alone.
 */
export function useDismiss(ref: RefObject<HTMLElement | null>, handlers: Dismiss): (event: ReactKeyboardEvent) => void {
  const latest = useRef(handlers);
  useLayoutEffect(() => {
    latest.current = handlers;
  });
  useEffect(() => {
    const inside = (target: EventTarget | null): boolean =>
      target instanceof Element && (ref.current?.contains(target) === true || target.closest(OVER) !== null);
    const onDown = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Element) || inside(target)) return;
      if (latest.current.isTrigger?.(target) === true) {
        event.preventDefault();
        swallowNextClick();
      }
      latest.current.onOutside();
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented || inside(event.target)) return;
      if (document.querySelector(".bn-suggestion-menu") !== null) return;
      event.preventDefault();
      latest.current.onEscape();
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [ref]);
  return (event) => {
    if (event.key !== "Escape" || event.nativeEvent.isComposing || event.defaultPrevented) return;
    event.preventDefault();
    latest.current.onEscape();
  };
}
