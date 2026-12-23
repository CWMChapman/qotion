import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

const KEY_STEP = 5;

const clamp = (value: number): number => Math.min(100, Math.max(0, Math.round(value * 10) / 10));

/** How far the cropped image can travel under `box`, in pixels; the box height when the image is not measurable. */
function travel(box: HTMLElement): number {
  const image = box.querySelector("img");
  if (image === null || image.naturalWidth === 0) return box.clientHeight || 1;
  const rendered = (box.clientWidth * image.naturalHeight) / image.naturalWidth;
  return Math.max(0, rendered - box.clientHeight);
}

export interface CoverReposition {
  /** The unsaved focus while repositioning, else null. */
  draft: number | null;
  start: () => void;
  cancel: () => void;
  save: () => void;
  surface: {
    onPointerDown: (event: PointerEvent<HTMLElement>) => void;
    onPointerMove: (event: PointerEvent<HTMLElement>) => void;
    onPointerUp: () => void;
    onPointerCancel: () => void;
  };
  onKeyDown: (event: KeyboardEvent) => void;
}

/** Drag or arrow keys move an image cover's vertical focus; Enter or `save` writes, Escape or `cancel` restores. */
export function useCoverReposition(current: number, onSave: (positionY: number) => void): CoverReposition {
  const [draft, setDraft] = useState<number | null>(null);
  const drag = useRef<{ y: number; from: number; travel: number } | null>(null);

  const cancel = (): void => {
    drag.current = null;
    setDraft(null);
  };
  const save = (): void => {
    if (draft !== null) onSave(draft);
    cancel();
  };
  const release = (): void => {
    drag.current = null;
  };

  return {
    draft,
    start: () => setDraft(current),
    cancel,
    save,
    surface: {
      onPointerDown: (event) => {
        if (draft === null) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        drag.current = { y: event.clientY, from: draft, travel: travel(event.currentTarget) };
      },
      onPointerMove: (event) => {
        const held = drag.current;
        if (held === null || held.travel === 0) return;
        // The image follows the pointer: dragging down shows more of its top.
        setDraft(clamp(held.from - ((event.clientY - held.y) / held.travel) * 100));
      },
      onPointerUp: release,
      onPointerCancel: release,
    },
    onKeyDown: (event) => {
      if (draft === null) return;
      // Enter on Save or Cancel is that button's own click.
      if (event.key === "Enter" && event.target instanceof HTMLButtonElement) return;
      if (event.key === "ArrowUp") setDraft(clamp(draft - KEY_STEP));
      else if (event.key === "ArrowDown") setDraft(clamp(draft + KEY_STEP));
      else if (event.key === "Enter") save();
      else if (event.key === "Escape") cancel();
      else return;
      // A peek must not take the Escape as its own.
      event.preventDefault();
      event.stopPropagation();
    },
  };
}
