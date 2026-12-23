import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import { IconDrag } from "./Icons.tsx";
import { dropTarget, reorderKeyTarget, reorderRows, showDropLine } from "./useReorder.ts";
import "./ReorderHandle.css";

export interface ReorderHandleProps {
  /** What is being moved, for the accessible name. */
  name: string;
  /** The row's current place among its siblings (marked `data-reorder-row`). */
  index: number;
  /** Asks for the row to sit at `to` among the others (as if removed, then inserted). */
  onMove: (to: number) => void;
}

/**
 * The six dots of a reorderable row: drag by mouse or touch, or focus it and press Alt+Up / Alt+Down.
 * The row carries `data-reorder-row`. A phone sheet does not read the drag as a swipe to close.
 */
export function ReorderHandle({ name, index, onMove }: ReorderHandleProps) {
  const dragging = useRef(false);
  const button = useRef<HTMLButtonElement>(null);
  const row = () => button.current?.closest("[data-reorder-row]") ?? null;
  const end = () => {
    dragging.current = false;
    showDropLine(row(), index, null);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const to = reorderKeyTarget(e, index);
    if (to === null) return;
    e.preventDefault();
    e.stopPropagation();
    if (to < 0 || to >= reorderRows(row()).length) return;
    onMove(to);
    // Moving the row in the DOM can drop focus; the next frame puts it back.
    requestAnimationFrame(() => {
      const el = button.current;
      if (el?.isConnected === true && document.activeElement !== el) el.focus();
    });
  };
  return (
    <button
      ref={button}
      type="button"
      className="reorder-handle"
      aria-label={`Reorder ${name}`}
      title="Drag to reorder (Alt+Up/Down)"
      onTouchStart={(e) => e.stopPropagation()}
      onPointerDown={(e: PointerEvent<HTMLButtonElement>) => {
        e.stopPropagation();
        if (!e.isPrimary || e.button !== 0) return;
        dragging.current = true;
        e.currentTarget.setPointerCapture?.(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (dragging.current) showDropLine(row(), index, e.clientY);
      }}
      onPointerUp={(e) => {
        if (!dragging.current) return;
        end();
        const to = dropTarget(row(), e.clientY);
        if (to !== index) onMove(to);
      }}
      onPointerCancel={end}
      onKeyDown={onKeyDown}
    >
      <IconDrag size={14} />
    </button>
  );
}
