// Where a comment's text is in the page, and keeping it in view above a bottom sheet.
import { useEffect, useLayoutEffect, useRef } from "react";
import type { ThreadId } from "@tn/core/contracts";

export const highlightOf = (ids: readonly ThreadId[]): Element | null =>
  ids.map((id) => document.querySelector(`[data-thread-ids*="${id}"]`)).find((found) => found !== null) ?? null;

/** The editor at this height, for a thread with no highlight drawn. Of several, the last: a peek lies over its page. */
export function editorAt(y: number): Element | null {
  const distance = (editor: Element): number => {
    const rect = editor.getBoundingClientRect();
    return Math.max(rect.top - y, y - rect.bottom, 0);
  };
  return [...document.querySelectorAll(".bn-editor")].reduce<Element | null>(
    (best, editor) => (best === null || distance(editor) <= distance(best) ? editor : best),
    null,
  );
}

/** Below the top bar. */
const TOP = 70;

function scrollerOf(element: Element): Element | null {
  for (let node = element.parentElement; node !== null; node = node.parentElement) {
    if (node.scrollHeight > node.clientHeight && /auto|scroll/.test(getComputedStyle(node).overflowY)) return node;
  }
  return document.scrollingElement;
}

/** The visible band in client px. iOS pans the visual viewport for the keyboard, so it can start below 0. */
const visibleBand = (): { top: number; height: number } => ({
  top: window.visualViewport?.offsetTop ?? 0,
  height: window.visualViewport?.height ?? window.innerHeight,
});

/**
 * Scrolls the line into the upper part of what the keyboard and the sheet leave visible: once the highlight is
 * drawn, and again when the keyboard changes the visible height.
 */
export function useRevealAboveSheet(measure: () => { centerY: number; from: Element | null } | null): void {
  const latest = useRef(measure);
  useLayoutEffect(() => {
    latest.current = measure;
  });
  useEffect(() => {
    const reveal = (): void => {
      const line = latest.current();
      const from = line?.from ?? (line ? editorAt(line.centerY) : null);
      if (!line || !from) return;
      const { top, height } = visibleBand();
      if (line.centerY >= top + TOP && line.centerY <= top + height * 0.3) return;
      const scroller = scrollerOf(from);
      if (scroller) scroller.scrollTop += line.centerY - (top + Math.max(TOP, height * 0.2));
    };
    const frame = requestAnimationFrame(reveal);
    window.visualViewport?.addEventListener("resize", reveal);
    window.visualViewport?.addEventListener("scroll", reveal);
    return () => {
      cancelAnimationFrame(frame);
      window.visualViewport?.removeEventListener("resize", reveal);
      window.visualViewport?.removeEventListener("scroll", reveal);
    };
  }, []);
}

/** The sheet is for reading first: the editor gives up the focus, so the keyboard closes. */
export function useLeaveEditor(): void {
  useEffect(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.closest(".bn-editor")) active.blur();
  }, []);
}
