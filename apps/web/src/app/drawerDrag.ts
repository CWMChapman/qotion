// The mobile drawer's drag: it follows the finger and settles by speed or position on release.

/** How far a finger moves before it counts as a drag. */
const SLOP_PX = 10;
/** A closed drawer is pulled from this strip at the left edge. */
const EDGE_PX = 20;
/** A finger held longer than this before moving is selecting text, not pulling. */
const HOLD_MS = 400;
/** px per ms: a faster release goes the way it was flicked, whatever the position. */
const FLICK = 0.3;
/** A slow drag past this share of the width changes the drawer's state. */
const SETTLE = 1 / 3;

/** Anything stacked over the drawer owns Escape. */
export const OVERLAY = '.popover, [role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"], .bn-suggestion-menu';

interface Drag {
  x: number;
  y: number;
  t: number;
  /** Set once the movement is clearly horizontal. */
  width: number | null;
  lastX: number;
  lastT: number;
  velocity: number;
}

/** Whether the touched spot can itself still scroll back to the left. */
function scrolledSideways(target: Element): boolean {
  for (let node: Element | null = target; node !== null; node = node.parentElement) if (node.scrollLeft > 0) return true;
  return false;
}

/** Whether the touch lands in text that is being selected: its handles own the drag. */
function selectingText(target: Element): boolean {
  return target.closest('[contenteditable="true"]') !== null && window.getSelection()?.isCollapsed === false;
}

/** The drawer follows the finger; `progress` is 0 closed to 1 open, null hands it back to the stylesheet. */
function paint(width: number, progress: number | null): void {
  const sidebar = document.querySelector<HTMLElement>(".app > .sidebar");
  const app = document.querySelector<HTMLElement>(".app");
  const backdrop = document.querySelector<HTMLElement>(".sb-backdrop");
  if (progress === null) {
    sidebar?.style.removeProperty("transform");
    sidebar?.style.removeProperty("visibility");
    sidebar?.style.removeProperty("transition");
    backdrop?.style.removeProperty("opacity");
    app?.removeAttribute("data-drawer-drag");
    app?.style.removeProperty("--drawer-progress");
    return;
  }
  if (sidebar !== null) {
    sidebar.style.transition = "none";
    sidebar.style.visibility = "visible";
    sidebar.style.transform = `translateX(${(progress - 1) * width}px)`;
  }
  if (backdrop !== null) backdrop.style.opacity = String(progress);
  else {
    app?.setAttribute("data-drawer-drag", "");
    app?.style.setProperty("--drawer-progress", String(progress));
  }
}

const progressAt = (drag: Drag, width: number, open: boolean): number =>
  Math.min(1, Math.max(0, (open ? 1 : 0) + (drag.lastX - drag.x) / width));

/** A drag may begin on the open drawer or its scrim, or at the left edge while it is closed. */
function startDrag(event: TouchEvent, open: boolean): Drag | null {
  const touch = event.touches[0];
  const target = event.target;
  if (touch === undefined || event.touches.length > 1 || !(target instanceof Element)) return null;
  const usable = open
    ? target.closest(".sidebar, .sb-backdrop") !== null
    : touch.clientX <= EDGE_PX && document.querySelector(OVERLAY) === null && !scrolledSideways(target) && !selectingText(target);
  if (!usable) return null;
  return { x: touch.clientX, y: touch.clientY, t: event.timeStamp, width: null, lastX: touch.clientX, lastT: event.timeStamp, velocity: 0 };
}

/** Mostly sideways, the way that changes the drawer, and for a closed one not after a long press. */
function isPull({ x, y, heldMs }: { x: number; y: number; heldMs: number }, open: boolean): boolean {
  if (Math.abs(x) <= y) return false;
  return open ? x < 0 : x > 0 && heldMs <= HOLD_MS;
}

/** Returns the drag to keep following, or null once it turns out to be a scroll. */
function moveDrag(event: TouchEvent, drag: Drag, open: boolean): Drag | null {
  const touch = event.touches[0];
  if (touch === undefined) return drag;
  const dx = touch.clientX - drag.x;
  if (drag.width === null) {
    const dy = Math.abs(touch.clientY - drag.y);
    if (Math.abs(dx) < SLOP_PX && dy < SLOP_PX) return drag;
    // Vertical, the wrong way, or after a long press: not a pull.
    if (!isPull({ x: dx, y: dy, heldMs: event.timeStamp - drag.t }, open)) return null;
    drag.width = document.querySelector<HTMLElement>(".app > .sidebar")?.offsetWidth || 320;
  }
  if (event.cancelable) event.preventDefault();
  const elapsed = event.timeStamp - drag.lastT;
  if (elapsed > 0) drag.velocity = (touch.clientX - drag.lastX) / elapsed;
  drag.lastX = touch.clientX;
  drag.lastT = event.timeStamp;
  paint(drag.width, progressAt(drag, drag.width, open));
  return drag;
}

/** Whether the released drawer should end up open; the stylesheet takes over from where the finger left it. */
function settleDrag(event: TouchEvent, drag: Drag, open: boolean): boolean {
  if (drag.width === null) return open;
  // A finger that rested before lifting has no speed.
  const velocity = event.timeStamp - drag.lastT > 100 ? 0 : drag.velocity;
  const progress = progressAt(drag, drag.width, open);
  paint(drag.width, null);
  if (event.type === "touchcancel") return open;
  if (Math.abs(velocity) > FLICK) return velocity > 0;
  return progress > (open ? 1 - SETTLE : SETTLE);
}

/** Listens for the drag; `onChange` hears the state a release asks for. Returns the removal. */
export function watchDrawerDrag(open: boolean, onChange: (open: boolean) => void): () => void {
  let drag: Drag | null = null;
  const onStart = (event: TouchEvent): void => {
    drag = startDrag(event, open);
  };
  const onMove = (event: TouchEvent): void => {
    if (drag !== null) drag = moveDrag(event, drag, open);
  };
  const onEnd = (event: TouchEvent): void => {
    const done = drag;
    drag = null;
    if (done === null) return;
    const wantsOpen = settleDrag(event, done, open);
    if (wantsOpen !== open) onChange(wantsOpen);
  };
  document.addEventListener("touchstart", onStart, { passive: true });
  document.addEventListener("touchmove", onMove, { passive: false });
  document.addEventListener("touchend", onEnd);
  document.addEventListener("touchcancel", onEnd);
  return () => {
    paint(0, null);
    document.removeEventListener("touchstart", onStart);
    document.removeEventListener("touchmove", onMove);
    document.removeEventListener("touchend", onEnd);
    document.removeEventListener("touchcancel", onEnd);
  };
}
