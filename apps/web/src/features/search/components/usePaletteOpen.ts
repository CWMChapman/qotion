import { useEffect, useLayoutEffect, type RefObject } from "react";

export interface PaletteOpenOptions {
  isVisible: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  setActive: (index: number) => void;
  close: () => void;
}

/** What opening and closing the palette resets: query selected, highlight on top, closed by Back. */
export function usePaletteOpen({ isVisible, inputRef, setActive, close }: PaletteOpenOptions): void {
  useLayoutEffect(() => {
    if (isVisible) inputRef.current?.select();
  }, [isVisible, inputRef]);

  // Reset while closed, so the next open never scrolls to the old highlight.
  useEffect(() => {
    if (!isVisible) setActive(0);
  }, [isVisible, setActive]);

  useEffect(() => {
    if (!isVisible) return;
    window.addEventListener("popstate", close);
    return () => window.removeEventListener("popstate", close);
  }, [isVisible, close]);
}
