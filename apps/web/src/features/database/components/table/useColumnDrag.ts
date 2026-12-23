import { type PointerEvent, useState } from "react";
import type { PropertyDefParsed, PropertyId } from "@tn/core/contracts";
import type { DbRef } from "../../selectors.ts";
import { moveColumn } from "../property-editor/propertyOps.ts";

const THRESHOLD = 4;

export interface ColumnDrag {
  /** Index of the column the dragged one would land before (cols.length = the end), or null when not dragging. */
  dropAt: number | null;
  start(e: PointerEvent<HTMLElement>, id: PropertyId, onDragStart: () => void): void;
}

/** Drag a header cell sideways to reorder the view's columns. */
export function useColumnDrag(dbRef: DbRef | undefined, cols: PropertyDefParsed[]): ColumnDrag {
  const [dropAt, setDropAt] = useState<number | null>(null);

  const start: ColumnDrag["start"] = (e, id, onDragStart) => {
    const row = e.currentTarget.parentElement;
    if (e.button !== 0 || e.pointerType === "touch" || row === null || dbRef === undefined) return;
    const startX = e.clientX;
    let at: number | null = null;
    const move = (ev: globalThis.PointerEvent) => {
      if (at === null && Math.abs(ev.clientX - startX) < THRESHOLD) return;
      if (at === null) onDragStart();
      const cells = [...row.children].map((c) => c.getBoundingClientRect());
      const found = cells.findIndex((r) => ev.clientX < r.left + r.width / 2);
      at = found < 0 ? cells.length : found;
      setDropAt(at);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      setDropAt(null);
      const from = cols.findIndex((c) => c.id === id);
      if (at !== null && at !== from && at !== from + 1) moveColumn(dbRef, id, cols[at]?.id);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  return { dropAt, start };
}
