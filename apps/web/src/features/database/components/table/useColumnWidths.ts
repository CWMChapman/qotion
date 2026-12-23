import { type PointerEvent, useState, useSyncExternalStore } from "react";
import type { PropertyDefParsed, PropertyId, ViewConfigParsed, ViewId } from "@tn/core/contracts";
import { databaseActions } from "../../store.ts";

const DEFAULT_WIDTH = 200;
const DEFAULT_TITLE_WIDTH = 280;
const MIN_WIDTH = 60;
const MAX_WIDTH = 2000;
const MOBILE_MAX_VIEWPORT = 768;
/** The 16px gutter on each side of a table on a phone. */
const MOBILE_GUTTERS = 32;

const clamp = (n: number, min: number, max: number): number => Math.min(max, Math.max(min, n));

/** The width of a column nobody has resized: the title is wider than the rest. */
export const defaultWidth = (prop: Pick<PropertyDefParsed, "type">): number => (prop.type === "title" ? DEFAULT_TITLE_WIDTH : DEFAULT_WIDTH);

/**
 * The widths a table is drawn with. Above the mobile breakpoint these are the saved widths. On a
 * phone the title is clamped so the next column peeks in, other columns are bounded, and the last
 * column stretches when the table would be narrower than the screen. Layout only: never saved.
 */
export function layoutWidths(saved: readonly { isTitle: boolean; width: number }[], viewport: number): number[] {
  if (viewport > MOBILE_MAX_VIEWPORT) return saved.map((c) => c.width);
  const widths = saved.map((c) => (c.isTitle ? clamp(Math.round(viewport * 0.62), 200, 300) : clamp(c.width, 120, 240)));
  const spare = viewport - MOBILE_GUTTERS - widths.reduce((sum, w) => sum + w, 0);
  const last = widths.length - 1;
  if (last >= 0 && spare > 0) widths[last] = (widths[last] ?? 0) + spare;
  return widths;
}

function subscribeToResize(onChange: () => void): () => void {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
}

/** Column widths of a table view: a live width while a column is dragged, saved to the view on release. */
export function useColumnWidths(viewId: ViewId, config: ViewConfigParsed, cols: PropertyDefParsed[]) {
  const [live, setLive] = useState<{ propId: PropertyId; width: number } | null>(null);
  const viewport = useSyncExternalStore(subscribeToResize, () => window.innerWidth);
  const savedWidth = (prop: PropertyDefParsed): number =>
    live?.propId === prop.id ? live.width : (config.widths[prop.id] ?? defaultWidth(prop));
  const drawn = layoutWidths(cols.map((p) => ({ isTitle: p.type === "title", width: savedWidth(p) })), viewport);
  const widthOf = (prop: PropertyDefParsed): number => drawn[cols.findIndex((c) => c.id === prop.id)] ?? savedWidth(prop);
  const totalWidth = drawn.reduce((sum, w) => sum + w, 0);

  const startResize = (e: PointerEvent, prop: PropertyDefParsed) => {
    e.preventDefault();
    e.stopPropagation();
    // A phone draws clamped widths; a drag there would save them over the real ones.
    if (viewport <= MOBILE_MAX_VIEWPORT) return;
    const startX = e.clientX;
    const startW = widthOf(prop);
    let width = startW;
    const move = (ev: globalThis.PointerEvent) => {
      width = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(startW + ev.clientX - startX)));
      setLive({ propId: prop.id, width });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.classList.remove("col-resizing");
      setLive(null);
      databaseActions.updateView(viewId, (v) => ({ ...v, widths: { ...v.widths, [prop.id]: width } }));
    };
    document.body.classList.add("col-resizing");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return { widthOf, totalWidth, startResize };
}
