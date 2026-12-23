import { useEffect, useRef, type RefObject } from "react";

/** Returns a "rename ended by keyboard" callback; once the input is gone, focus goes back to the row's link. */
export function useRenameFocus(rowRef: RefObject<HTMLElement | null>, renaming: boolean): () => void {
  const pending = useRef(false);
  useEffect(() => {
    if (renaming || !pending.current) return;
    pending.current = false;
    rowRef.current?.querySelector<HTMLElement>(".sb-link")?.focus();
  }, [renaming, rowRef]);
  return () => {
    pending.current = true;
  };
}
