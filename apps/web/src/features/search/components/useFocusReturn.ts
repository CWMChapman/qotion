import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";

/** The caret or selection inside a rich-text editor, which refocusing the element alone would lose. */
function editorRange(el: Element | null): Range | null {
  const selection = window.getSelection();
  if (!(el instanceof HTMLElement) || !el.isContentEditable) return null;
  return selection !== null && selection.rangeCount > 0 ? selection.getRangeAt(0).cloneRange() : null;
}

/**
 * While `active`, focuses `inputRef`; afterwards gives focus (and the editor selection) back to
 * whatever had it. Call the returned function first when the close leads somewhere else.
 */
export function useFocusReturn(active: boolean, inputRef: RefObject<HTMLInputElement | null>): () => void {
  const skip = useRef(false);

  useLayoutEffect(() => {
    if (!active) return;
    skip.current = false;
    const previous = document.activeElement;
    const range = editorRange(previous);
    inputRef.current?.focus();
    return () => {
      if (skip.current || !(previous instanceof HTMLElement) || !previous.isConnected) return;
      previous.focus({ preventScroll: true });
      if (range === null) return;
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
    };
  }, [active, inputRef]);

  return useCallback(() => {
    skip.current = true;
  }, []);
}
