import { useLayoutEffect, type RefObject } from "react";

function fit(element: HTMLTextAreaElement): void {
  element.style.height = "auto";
  element.style.height = `${element.scrollHeight}px`;
}

/**
 * Grows a one-row title textarea to its wrapped text. Re-measured on every render (the text or a page layout class
 * may have changed the wrapping) and whenever the field's width changes (window or panel resize).
 */
export function useAutoHeight(ref: RefObject<HTMLTextAreaElement | null>): void {
  useLayoutEffect(() => {
    if (ref.current !== null) fit(ref.current);
  });

  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null || typeof ResizeObserver === "undefined") return;
    let width = element.clientWidth;
    // Only a new width: fitting changes the height, which must not loop back.
    const observer = new ResizeObserver(() => {
      if (element.clientWidth === width) return;
      width = element.clientWidth;
      fit(element);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
}
