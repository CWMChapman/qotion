import { type PointerEvent, type RefObject, useEffect, useRef, useState } from "react";
import type { View, ViewId } from "@tn/core/contracts";

const THRESHOLD = 4;

export interface ViewTabDrag {
  draggingId: ViewId | null;
  start(e: PointerEvent<HTMLElement>, id: ViewId): void;
  consumeDrag(): boolean;
  /** How far (px) the tab at `index` is drawn from its place: the dragged tab follows the pointer, the ones it passed make room. */
  offsetFor(index: number): number;
}

interface Cell {
  left: number;
  right: number;
  width: number;
}

/**
 * Where the tab at `from` is after being dragged by `rawDx`: its offset, kept inside the strip, and the slot (`0..cells.length`)
 * it would drop into. A neighbour gives way once the dragged tab's leading edge passes its middle.
 */
export function dragPlacement(cells: readonly Cell[], from: number, drag: { dx: number; maxSlot: number }): { dx: number; at: number } {
  const own = cells[from];
  const first = cells[0];
  const last = cells[drag.maxSlot - 1];
  if (own === undefined || first === undefined || last === undefined) return { dx: 0, at: from };
  const dx = Math.min(Math.max(drag.dx, first.left - own.left), Math.max(0, last.right - own.right));
  const mid = (c: Cell) => c.left + c.width / 2;
  if (dx > 0) return { dx, at: from + 1 + cells.filter((c, i) => i > from && i < drag.maxSlot && mid(c) < own.right + dx).length };
  return { dx, at: from - cells.filter((c, i) => i < from && mid(c) > own.left + dx).length };
}

interface DragState {
  id: ViewId;
  dx: number;
  at: number;
  width: number;
}

const validDropSlot = (from: number, at: number | null, length: number): at is number =>
  at !== null && from >= 0 && at >= 0 && at <= length && at !== from && at !== from + 1;

/** The last slot `id` may drop into: before the active tab when it is pinned from "N more…" (not next to the tab before it in `views`). */
export function lastSlot(views: readonly View[], shown: readonly View[], id: ViewId): number {
  const last = shown.at(-1);
  const prev = shown.at(-2);
  if (last === undefined || prev === undefined || last.config.id === id) return shown.length;
  const li = views.findIndex((v) => v.config.id === last.config.id);
  const pi = views.findIndex((v) => v.config.id === prev.config.id);
  return li === pi + 1 ? shown.length : shown.length - 1;
}

/** Subset-safe, bounds-checked anchor resolution; options object keeps param count <= 3. */
export function resolveDropAnchor(
  views: readonly View[],
  shown: readonly View[],
  target: { id: ViewId; at: number | null },
): ViewId | null | undefined {
  const { id } = target;
  const at = target.at === null ? null : Math.min(target.at, lastSlot(views, shown, id));
  const from = shown.findIndex((v) => v.config.id === id);
  if (!validDropSlot(from, at, shown.length)) return undefined;
  if (at === 0) {
    const firstIdx = views.findIndex((v) => v.config.id === shown[0]?.config.id);
    return firstIdx > 0 ? (views[firstIdx - 1]?.config.id ?? null) : null;
  }
  return shown[at - 1]?.config.id ?? null;
}

function attachWindowDrag(handlers: {
  onMove: (ev: globalThis.PointerEvent) => void;
  onUp: (ev: globalThis.PointerEvent) => void;
  onCancel: (ev: globalThis.PointerEvent) => void;
  onBlur: () => void;
}): () => void {
  window.addEventListener("pointermove", handlers.onMove);
  window.addEventListener("pointerup", handlers.onUp);
  window.addEventListener("pointercancel", handlers.onCancel);
  window.addEventListener("blur", handlers.onBlur);
  return () => {
    window.removeEventListener("pointermove", handlers.onMove);
    window.removeEventListener("pointerup", handlers.onUp);
    window.removeEventListener("pointercancel", handlers.onCancel);
    window.removeEventListener("blur", handlers.onBlur);
  };
}

interface BeginDragParams {
  strip: HTMLElement;
  id: ViewId;
  pointerId: number;
  startX: number;
  views: readonly View[];
  shown: readonly View[];
  onStart: () => void;
  onDrag: (state: DragState | null) => void;
  onCommit: (at: number | null) => void;
  onCleanup: () => void;
}

function beginTabDrag(p: BeginDragParams): () => void {
  let at: number | null = null;
  let cells: Cell[] = [];
  const finish = (commit: boolean) => {
    p.onCleanup();
    p.onDrag(null);
    p.onCommit(commit ? at : null);
  };
  return attachWindowDrag({
    onMove: (ev) => {
      if (ev.pointerId !== p.pointerId) return;
      if ((ev.buttons & 1) === 0) return finish(false);
      if (at === null && Math.abs(ev.clientX - p.startX) < THRESHOLD) return;
      if (at === null) {
        p.onStart();
        cells = [...p.strip.children].map((c) => c.getBoundingClientRect());
      }
      const from = p.shown.findIndex((v) => v.config.id === p.id);
      const placed = dragPlacement(cells, from, { dx: ev.clientX - p.startX, maxSlot: lastSlot(p.views, p.shown, p.id) });
      at = placed.at;
      p.onDrag({ id: p.id, ...placed, width: cells[from]?.width ?? 0 });
    },
    onUp: (ev) => {
      if (ev.pointerId === p.pointerId) finish(true);
    },
    onCancel: (ev) => {
      if (ev.pointerId === p.pointerId) finish(false);
    },
    onBlur: () => finish(false),
  });
}

/** Horizontal pointer drag-to-reorder for desktop view tabs inside `stripRef`. */
export function useViewTabDrag(
  stripRef: RefObject<HTMLElement | null>,
  opts: { views: readonly View[]; shown: readonly View[]; onMove: (id: ViewId, afterId: ViewId | null) => void },
): ViewTabDrag {
  const { views, shown, onMove } = opts;
  const [drag, setDrag] = useState<DragState | null>(null);
  const draggedRef = useRef(false);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => () => cleanupRef.current?.(), []);

  const start: ViewTabDrag["start"] = (e, id) => {
    if (!e.isPrimary || e.button !== 0 || e.pointerType === "touch") return;
    if (e.target instanceof Element && e.target.closest(".view-tab-more") !== null) return;
    const strip = stripRef.current;
    if (strip === null || views.length <= 1) return;
    cleanupRef.current?.();
    draggedRef.current = false;
    cleanupRef.current = beginTabDrag({
      strip,
      id,
      pointerId: e.pointerId,
      startX: e.clientX,
      views,
      shown,
      onStart: () => {
        draggedRef.current = true;
      },
      onDrag: setDrag,
      onCommit: (at) => {
        if (at !== null) {
          const anchor = resolveDropAnchor(views, shown, { id, at });
          if (anchor !== undefined) onMove(id, anchor);
        }
        requestAnimationFrame(() => {
          draggedRef.current = false;
        });
      },
      onCleanup: () => {
        cleanupRef.current?.();
        cleanupRef.current = null;
      },
    });
  };

  const offsetFor = (index: number): number => {
    if (drag === null) return 0;
    const from = shown.findIndex((v) => v.config.id === drag.id);
    if (index === from) return drag.dx;
    if (index > from && index < drag.at) return -drag.width;
    return index >= drag.at && index < from ? drag.width : 0;
  };

  const consumeDrag = (): boolean => {
    const was = draggedRef.current;
    draggedRef.current = false;
    return was;
  };

  return { draggingId: drag?.id ?? null, start, consumeDrag, offsetFor };
}
