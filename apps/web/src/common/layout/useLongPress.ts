import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from "react";

export interface LongPressOptions {
  /** How long the finger has to rest. */
  ms?: number;
  /** Movement in px that turns the press into a scroll or drag. */
  tolerance?: number;
}

export interface LongPressHandlers {
  onContextMenu: (event: { preventDefault: () => void }) => void;
}

interface Press {
  touch: boolean;
  fired: boolean;
  x: number;
  y: number;
  timer: number | undefined;
}

/**
 * A touch or pen long press on `ref`'s element. The click that follows is
 * swallowed. Put the returned `onContextMenu` on the same element: Android raises that event for a
 * long press, and it must not open a second menu. Mouse presses are left alone.
 */
export function useLongPress(
  ref: RefObject<HTMLElement | null>,
  onLongPress: () => void,
  { ms = 500, tolerance = 8 }: LongPressOptions = {},
): LongPressHandlers {
  const callback = useRef(onLongPress);
  useLayoutEffect(() => {
    callback.current = onLongPress;
  });
  const press = useRef<Press>({ touch: false, fired: false, x: 0, y: 0, timer: undefined });

  const cancel = useCallback(() => window.clearTimeout(press.current.timer), []);
  const fire = useCallback(() => {
    cancel();
    if (press.current.fired) return;
    press.current.fired = true;
    navigator.vibrate?.(10);
    callback.current();
  }, [cancel]);

  useEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const onDown = (event: PointerEvent): void => {
      cancel();
      const touch = event.pointerType !== "mouse";
      press.current = { touch, fired: false, x: event.clientX, y: event.clientY, timer: undefined };
      if (touch) press.current.timer = window.setTimeout(fire, ms);
    };
    const onMove = (event: PointerEvent): void => {
      if (Math.hypot(event.clientX - press.current.x, event.clientY - press.current.y) > tolerance) cancel();
    };
    const onClick = (event: MouseEvent): void => {
      if (!press.current.fired) return;
      press.current.fired = false;
      event.preventDefault();
      event.stopPropagation();
    };
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", cancel);
    el.addEventListener("pointercancel", cancel);
    el.addEventListener("click", onClick, true);
    return () => {
      cancel();
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", cancel);
      el.removeEventListener("pointercancel", cancel);
      el.removeEventListener("click", onClick, true);
    };
  }, [ref, ms, tolerance, cancel, fire]);

  const onContextMenu = useCallback<LongPressHandlers["onContextMenu"]>(
    (event) => {
      if (!press.current.touch) return;
      event.preventDefault();
      fire();
    },
    [fire],
  );
  return { onContextMenu };
}
