// Touch (and pen) drag of a board card: long press lifts it, release drops it; a press that never moves opens the
// card's actions. Pointer events, because HTML5 drag does not follow a finger.
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef } from "react";
import type { RowId } from "@tn/core/contracts";
import type { BoardDrag } from "./dnd.ts";
import { type Point, makeGhost, scrollTowards, scrollerOf, targetAt } from "./touchGhost.ts";

export const LIFT_MS = 350;
const SLOP = 8;

export interface TouchDragOptions {
  rowId: RowId;
  drag: BoardDrag;
  /** The card's `draggable` for the mouse; a touch turns native dragging off. */
  native: boolean;
  /** False while the card's title is being edited. */
  enabled: boolean;
  onHold: () => void;
}

interface Press {
  from: Point;
  at: Point;
  lifted: boolean;
  moved: boolean;
  lift: number;
  frame: number;
  ghost: HTMLElement | null;
  scrollX: HTMLElement | null;
}

/** The touch gestures of one card, from press to drop. */
class CardTouch {
  private press: Press | null = null;
  private swallowClick = false;
  readonly card: HTMLElement;
  readonly latest: RefObject<TouchDragOptions>;
  readonly touching: RefObject<boolean>;

  constructor(card: HTMLElement, latest: RefObject<TouchDragOptions>, touching: RefObject<boolean>) {
    this.card = card;
    this.latest = latest;
    this.touching = touching;
  }

  /** Adds the card's listeners; returns their removal. */
  listen(): () => void {
    this.card.addEventListener("pointerdown", this.onDown);
    this.card.addEventListener("touchmove", this.onTouchMove, { passive: false });
    this.card.addEventListener("click", this.onClick, true);
    return () => {
      this.onCancel();
      this.card.removeEventListener("pointerdown", this.onDown);
      this.card.removeEventListener("touchmove", this.onTouchMove);
      this.card.removeEventListener("click", this.onClick, true);
    };
  }

  private stop(): void {
    const press = this.press;
    if (press === null) return;
    window.clearTimeout(press.lift);
    cancelAnimationFrame(press.frame);
    press.ghost?.remove();
    press.scrollX?.classList.remove("is-touch-dragging");
    window.removeEventListener("pointermove", this.onMove);
    window.removeEventListener("pointerup", this.onUp);
    window.removeEventListener("pointercancel", this.onCancel);
    this.press = null;
  }

  private hover(): void {
    if (this.press !== null) this.latest.current.drag.hover(targetAt(this.card, this.press.at, this.latest.current.rowId));
  }

  // Runs while the card is carried: scrolls the board sideways and the page up and down near the edges.
  private autoScroll(scrollY: HTMLElement | null): void {
    const press = this.press;
    if (press === null) return;
    if (press.moved) {
      const sideways = scrollTowards(press.scrollX, "x", press.at);
      if (scrollTowards(scrollY, "y", press.at) || sideways) this.hover();
    }
    press.frame = requestAnimationFrame(() => this.autoScroll(scrollY));
  }

  private readonly lift = (): void => {
    const press = this.press;
    if (press === null) return;
    press.lifted = true;
    this.swallowClick = true;
    navigator.vibrate?.(10);
    press.ghost = makeGhost(this.card);
    press.scrollX = scrollerOf(this.card, "x");
    press.scrollX?.classList.add("is-touch-dragging");
    this.latest.current.drag.start(this.latest.current.rowId);
    this.autoScroll(scrollerOf(this.card, "y"));
  };

  private readonly openActions = (): void => {
    this.stop();
    this.latest.current.drag.end();
    this.latest.current.onHold();
  };

  private readonly onDown = (event: PointerEvent): void => {
    this.onCancel();
    this.swallowClick = false;
    this.touching.current = event.pointerType !== "mouse";
    if (!this.touching.current) {
      this.card.draggable = this.latest.current.native;
      return;
    }
    if (!this.latest.current.enabled || (event.target instanceof Element && event.target.closest("button, input, a") !== null)) return;
    this.card.draggable = false;
    const from = { x: event.clientX, y: event.clientY };
    const lift = window.setTimeout(this.lift, LIFT_MS);
    this.press = { from, at: from, lifted: false, moved: false, lift, frame: 0, ghost: null, scrollX: null };
    window.addEventListener("pointermove", this.onMove);
    window.addEventListener("pointerup", this.onUp);
    window.addEventListener("pointercancel", this.onCancel);
  };

  private readonly onMove = (event: PointerEvent): void => {
    const press = this.press;
    if (press === null) return;
    press.at = { x: event.clientX, y: event.clientY };
    const dx = press.at.x - press.from.x;
    const dy = press.at.y - press.from.y;
    const far = Math.hypot(dx, dy) > SLOP;
    // Moving before the lift is a scroll.
    if (!press.lifted) return far ? this.stop() : undefined;
    if (!press.moved && !far) return;
    press.moved = true;
    if (press.ghost !== null) press.ghost.style.transform = `translate(${dx}px, ${dy}px)`;
    this.hover();
  };

  private readonly onUp = (event: PointerEvent): void => {
    const press = this.press;
    if (press === null) return;
    if (!press.lifted) return this.stop();
    if (!press.moved) return this.openActions();
    const target = targetAt(this.card, { x: event.clientX, y: event.clientY }, this.latest.current.rowId);
    this.stop();
    if (target === null) this.latest.current.drag.end();
    else this.latest.current.drag.drop(target);
  };

  private readonly onCancel = (): void => {
    const lifted = this.press?.lifted === true;
    this.stop();
    if (lifted) this.latest.current.drag.end();
  };

  private readonly onTouchMove = (event: TouchEvent): void => {
    if (this.press?.lifted === true && event.cancelable) event.preventDefault();
  };

  private readonly onClick = (event: MouseEvent): void => {
    if (!this.swallowClick) return;
    this.swallowClick = false;
    event.preventDefault();
    event.stopPropagation();
  };
}

/** Returns the card's context-menu guard: true when the event belongs to a touch press and was swallowed. */
export function useTouchDrag(ref: RefObject<HTMLElement | null>, options: TouchDragOptions): (event: { preventDefault: () => void }) => boolean {
  const latest = useRef(options);
  useLayoutEffect(() => {
    latest.current = options;
  });
  const touching = useRef(false);

  useEffect(() => (ref.current === null ? undefined : new CardTouch(ref.current, latest, touching).listen()), [ref]);

  return useCallback((event) => {
    if (!touching.current) return false;
    event.preventDefault();
    return true;
  }, []);
}
