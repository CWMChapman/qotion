// Row drag of the list view: HTML5 drag from the handle on desktop, a lifted row following the finger on a phone.
import { type DragEvent, type RefObject, useEffect, useRef, useState } from "react";
import type { RowId } from "@tn/core/contracts";
import { followTouch } from "./touchLift.ts";

/** The rows of one group in view order; an ungrouped list is the one group "". */
export interface DragList {
  key: string;
  ids: RowId[];
}

/** The gap under the pointer: before row `index` of the group `key`. */
export interface DropGap {
  key: string;
  index: number;
}

export interface DropPlan {
  rowId: RowId;
  key: string;
  sameGroup: boolean;
  afterRowId: RowId | null;
  beforeRowId: RowId | null;
}

/** What a drop of `rowId` into `gap` asks for; null when the row is already there. */
export function planDrop(lists: readonly DragList[], rowId: RowId, gap: DropGap): DropPlan | null {
  const from = lists.find((l) => l.ids.includes(rowId));
  const to = lists.find((l) => l.key === gap.key);
  if (from === undefined || to === undefined) return null;
  const sameGroup = from.key === to.key;
  const at = from.ids.indexOf(rowId);
  const index = sameGroup && at < gap.index ? gap.index - 1 : gap.index;
  if (sameGroup && index === at) return null;
  const others = to.ids.filter((id) => id !== rowId);
  return { rowId, key: to.key, sameGroup, afterRowId: others[index - 1] ?? null, beforeRowId: others[index] ?? null };
}

/** The gap at a point of `target`: above or below a row's middle, a group's top on its heading, else its end. */
function gapAt(lists: readonly DragList[], target: Element, y: number): DropGap | null {
  const key = target.closest<HTMLElement>("[data-list-group]")?.dataset["listGroup"];
  const list = lists.find((l) => l.key === key);
  if (list === undefined) return null;
  const row = target.closest<HTMLElement>("[data-list-row]");
  const at = list.ids.findIndex((id) => id === row?.dataset["listRow"]);
  if (row !== null && at >= 0) {
    const box = row.getBoundingClientRect();
    return { key: list.key, index: y > box.top + box.height / 2 ? at + 1 : at };
  }
  return { key: list.key, index: target.closest("[data-list-head]") === null ? list.ids.length : 0 };
}

export interface ListDrag {
  dragId: RowId | null;
  gap: DropGap | null;
  start: (rowId: RowId) => void;
  /** A long press: the row follows the finger; letting go where it started calls `still`. */
  lift: (rowId: RowId, from: { x: number; y: number }, still: () => void) => void;
  end: () => void;
  onDragOver: (event: DragEvent) => void;
  onDrop: (event: DragEvent) => void;
}

interface DropSteps {
  gapOf: (target: EventTarget | null, y: number) => DropGap | null;
  hover: (gap: DropGap) => void;
  release: (gap: DropGap | null) => void;
}

/** The HTML5 drag events of the list. Anything else dragged over it (a file, a board card) is not ours to take. */
function pointerDrop(dragged: RefObject<RowId | null>, { gapOf, hover, release }: DropSteps): Pick<ListDrag, "onDragOver" | "onDrop"> {
  return {
    onDragOver: (e) => {
      if (dragged.current === null) return;
      const next = gapOf(e.target, e.clientY);
      if (next === null) return;
      e.preventDefault();
      e.stopPropagation();
      hover(next);
    },
    onDrop: (e) => {
      if (dragged.current === null) return;
      e.preventDefault();
      e.stopPropagation();
      release(gapOf(e.target, e.clientY));
    },
  };
}

/** Holds the page still under a lifted row. Attached before any touch starts, or the browser scrolls (and cancels the pointer). */
function useHoldScroll(root: RefObject<HTMLElement | null>, lifted: RefObject<boolean>, stop: RefObject<() => void>): void {
  useEffect(() => {
    const el = root.current;
    const hold = (e: TouchEvent): void => {
      if (lifted.current) e.preventDefault();
    };
    el?.addEventListener("touchmove", hold, { passive: false });
    return () => {
      el?.removeEventListener("touchmove", hold);
      stop.current();
    };
  }, [root, lifted, stop]);
}

export function useListDrag(root: RefObject<HTMLElement | null>, lists: readonly DragList[], onDrop: (plan: DropPlan) => void): ListDrag {
  const [dragId, setDragId] = useState<RowId | null>(null);
  const [gap, setGap] = useState<DropGap | null>(null);
  // Native listeners and drop events read the latest values, not those of the render that attached them.
  const latest = useRef({ lists, onDrop });
  useEffect(() => {
    latest.current = { lists, onDrop };
  });
  const dragged = useRef<RowId | null>(null);
  const lifted = useRef(false);
  const stopTouch = useRef<() => void>(() => undefined);
  useHoldScroll(root, lifted, stopTouch);

  const start = (rowId: RowId): void => {
    dragged.current = rowId;
    setDragId(rowId);
  };
  const end = (): void => {
    stopTouch.current();
    dragged.current = null;
    lifted.current = false;
    setDragId(null);
    setGap(null);
  };
  const hover = (next: DropGap | null): void => setGap((cur) => (cur?.key === next?.key && cur?.index === next?.index ? cur : next));
  const gapOf = (target: EventTarget | null, y: number): DropGap | null => (target instanceof Element ? gapAt(latest.current.lists, target, y) : null);
  const release = (at: DropGap | null): void => {
    const rowId = dragged.current;
    const plan = rowId === null || at === null ? null : planDrop(latest.current.lists, rowId, at);
    end();
    if (plan !== null) latest.current.onDrop(plan);
  };

  return {
    dragId,
    gap,
    start,
    end,
    lift: (rowId, from, still) => {
      stopTouch.current();
      start(rowId);
      lifted.current = true;
      stopTouch.current = followTouch({
        from,
        move: (target, y) => hover(gapOf(target, y)),
        drop: (target, y) => release(gapOf(target, y)),
        still: () => {
          end();
          still();
        },
        cancel: end,
      });
    },
    ...pointerDrop(dragged, { gapOf, hover, release }),
  };
}
