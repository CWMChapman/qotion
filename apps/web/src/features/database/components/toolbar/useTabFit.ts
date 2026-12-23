import { type RefObject, useLayoutEffect, useState } from "react";

const MORE_TAB_WIDTH = 90;
/** The add-view button and the active tab's "…", which must always fit beside the tabs. */
const CONTROLS_WIDTH = 54;

/** Which tabs fit: the active one always, then the others in order. */
export function fittingTabs(widths: readonly number[], available: number, activeIndex: number): number[] {
  const all = widths.map((_, i) => i);
  if (widths.reduce((sum, w) => sum + w, 0) <= available) return all;
  let used = MORE_TAB_WIDTH + (widths[activeIndex] ?? 0);
  const shown = [activeIndex];
  for (const i of all) {
    if (i === activeIndex) continue;
    used += widths[i] ?? 0;
    if (used > available) break;
    shown.push(i);
  }
  return shown.sort((a, b) => a - b);
}

/** Measures the hidden copies of the tabs against the room in `wrap`; null until measured (show all). */
export function useTabFit(refs: { wrap: RefObject<HTMLDivElement | null>; measure: RefObject<HTMLDivElement | null> }, activeIndex: number, key: unknown): number[] | null {
  const { wrap, measure } = refs;
  const [fit, setFit] = useState<number[] | null>(null);
  useLayoutEffect(() => {
    const el = wrap.current;
    const m = measure.current;
    if (el === null || m === null) return;
    const calc = () => {
      const widths = Array.from(m.children).map((c) => (c instanceof HTMLElement ? c.offsetWidth : 0));
      setFit(fittingTabs(widths, el.clientWidth - CONTROLS_WIDTH, activeIndex));
    };
    calc();
    const ro = new ResizeObserver(calc);
    ro.observe(el);
    return () => ro.disconnect();
  }, [wrap, measure, activeIndex, key]);
  return fit;
}
