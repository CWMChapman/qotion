// A lifted row following the finger: document listeners until it lifts off.

/** A finger that moves less than this still means "open the row actions". */
const SLOP = 8;

export interface TouchLift {
  from: { x: number; y: number };
  /** The finger moved over `target`. */
  move: (target: Element | null, y: number) => void;
  drop: (target: Element | null, y: number) => void;
  /** Let go where it started. */
  still: () => void;
  cancel: () => void;
}

/** Follows the current touch; returns what removes the listeners. */
export function followTouch({ from, move, drop, still, cancel }: TouchLift): () => void {
  let moved = false;
  const under = (e: PointerEvent): Element | null => document.elementFromPoint(e.clientX, e.clientY);
  const onMove = (e: PointerEvent): void => {
    moved ||= Math.hypot(e.clientX - from.x, e.clientY - from.y) > SLOP;
    if (moved) move(under(e), e.clientY);
  };
  const onUp = (e: PointerEvent): void => (moved ? drop(under(e), e.clientY) : still());
  document.addEventListener("pointermove", onMove);
  document.addEventListener("pointerup", onUp);
  document.addEventListener("pointercancel", cancel);
  return () => {
    document.removeEventListener("pointermove", onMove);
    document.removeEventListener("pointerup", onUp);
    document.removeEventListener("pointercancel", cancel);
  };
}
