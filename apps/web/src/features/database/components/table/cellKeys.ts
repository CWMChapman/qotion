import type { KeyboardEvent } from "react";

const STEPS: Record<string, readonly [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
/** What takes focus inside a cell; a read-only cell has none and is focused itself. */
const CELL_CONTROL = '.editable[tabindex], [role="checkbox"][tabindex="0"]';
/** Arrows inside these move the caret, not the cell. */
const TYPING = 'input, textarea, select, [contenteditable="true"]';

/** The cell the arrow was pressed on, unless the key belongs to a field or to an editor outside the table. */
function cellOf(e: KeyboardEvent<HTMLElement>): HTMLElement | null {
  const target = e.target;
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.defaultPrevented) return null;
  // Editors and menus are portals: their keys bubble here without being inside the table.
  if (!(target instanceof Element) || !e.currentTarget.contains(target) || target.matches(TYPING)) return null;
  return target.closest<HTMLElement>("[data-col]");
}

/** Arrow keys on a table cell move focus to the neighbouring cell (rows run across groups); Enter then opens its editor. */
export function onCellKeys(e: KeyboardEvent<HTMLElement>): void {
  const step = STEPS[e.key];
  if (step === undefined) return;
  const cell = cellOf(e);
  const row = cell?.parentElement;
  if (!cell || !row) return;
  e.preventDefault();
  const rows = [...e.currentTarget.querySelectorAll<HTMLElement>(".t-row.t-body")];
  const next = rows[rows.indexOf(row) + step[0]]?.querySelector<HTMLElement>(`[data-col="${Number(cell.dataset.col) + step[1]}"]`);
  if (next) (next.querySelector<HTMLElement>(CELL_CONTROL) ?? next).focus();
}
