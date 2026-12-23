// The DOM side of a touch drag: the copy that follows the finger, the drop target under it and edge scrolling.
import type { RowId } from "@tn/core/contracts";
import { type DropTarget, gapAt } from "./dnd.ts";

const EDGE = 40;
const STEP = 12;

export interface Point {
  x: number;
  y: number;
}

export type Axis = "x" | "y";

export function scrollerOf(el: HTMLElement, axis: Axis): HTMLElement | null {
  for (let node = el.parentElement; node !== null; node = node.parentElement) {
    const style = getComputedStyle(node);
    const overflow = axis === "x" ? style.overflowX : style.overflowY;
    const scrolls = axis === "x" ? node.scrollWidth > node.clientWidth : node.scrollHeight > node.clientHeight;
    if (scrolls && (overflow === "auto" || overflow === "scroll")) return node;
  }
  return null;
}

/** -1, 0 or 1: which edge of the span the pointer is near. */
const nearEdge = (at: number, from: number, to: number): number => (at < from + EDGE ? -1 : at > to - EDGE ? 1 : 0);

/** Scrolls `el` one step towards the edge the pointer is near; false when it is near none. */
export function scrollTowards(el: HTMLElement | null, axis: Axis, at: Point): boolean {
  if (el === null) return false;
  const box = el.getBoundingClientRect();
  const way = axis === "x" ? nearEdge(at.x, box.left, box.right) : nearEdge(at.y, box.top, box.bottom);
  if (way === 0) return false;
  el.scrollBy(axis === "x" ? { left: way * STEP } : { top: way * STEP });
  return true;
}

/** A copy of the card that follows the finger, carrying the board's and column's looks. */
export function makeGhost(card: HTMLElement): HTMLElement {
  const box = card.getBoundingClientRect();
  const ghost = document.createElement("div");
  const board = [...(card.closest(".board")?.classList ?? [])].filter((c) => c !== "board");
  const tone = [...(card.closest(".b-col")?.classList ?? [])].filter((c) => c.startsWith("board-column--"));
  ghost.className = ["b-ghost", ...board, ...tone].join(" ");
  ghost.setAttribute("aria-hidden", "true");
  Object.assign(ghost.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px` });
  ghost.innerHTML = card.outerHTML;
  ghost.firstElementChild?.removeAttribute("data-row-id");
  document.body.append(ghost);
  return ghost;
}

/** The gap of this card's board under the pointer, or null outside its columns. */
export function targetAt(card: HTMLElement, at: Point, rowId: RowId): DropTarget | null {
  const column = document.elementFromPoint?.(at.x, at.y)?.closest<HTMLElement>(".b-col");
  if (column === null || column === undefined || card.closest(".board")?.contains(column) !== true) return null;
  const key = column.dataset["group"];
  return key === undefined ? null : { key, index: gapAt(column, at.y, rowId) };
}
