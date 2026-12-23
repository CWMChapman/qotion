// Logic shared by every drag-to-reorder list: where a drop lands, how a list changes, which keys move a row,
// and the drop line. Rows are marked `data-reorder-row`; their siblings are the marked rows inside the nearest
// `data-reorder-scope` ancestor, else inside the row's parent.

/** Where a pointer at `y` lands among sibling rects (the dragged row excluded): how many sit above it. */
export function dropIndex(rects: readonly { top: number; height: number }[], y: number): number {
  return rects.filter((r) => r.top + r.height / 2 < y).length;
}

/** A copy of `list` with the item at `from` moved so it sits at index `to` of the result. */
export function movedBy<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  const [item] = next.splice(from, 1);
  if (item === undefined || to < 0 || to > next.length) return [...list];
  next.splice(to, 0, item);
  return next;
}

/** The index Alt+Up / Alt+Down moves the row at `index` to; null for any other key. */
export function reorderKeyTarget(e: { altKey: boolean; key: string }, index: number): number | null {
  if (!e.altKey) return null;
  if (e.key === "ArrowUp") return index - 1;
  if (e.key === "ArrowDown") return index + 1;
  return null;
}

/** Every reorderable row next to (and including) `row`, in document order. */
export function reorderRows(row: Element | null): HTMLElement[] {
  const scope = row?.closest("[data-reorder-scope]") ?? row?.parentElement;
  return [...(scope?.querySelectorAll<HTMLElement>("[data-reorder-row]") ?? [])];
}

/** Where a row dropped at `y` lands among the other rows of its list. */
export function dropTarget(row: Element | null, y: number): number {
  return dropIndex(reorderRows(row).filter((r) => r !== row).map((r) => r.getBoundingClientRect()), y);
}

/** The drop line: above the row now at the target place, or below the last one. `y` null clears it. */
export function showDropLine(row: Element | null, index: number, y: number | null): void {
  const rows = reorderRows(row);
  for (const r of rows) delete r.dataset.drop;
  if (y === null) return;
  const others = rows.filter((r) => r !== row);
  const to = dropTarget(row, y);
  if (to === index) return;
  const target = others[to];
  if (target !== undefined) target.dataset.drop = "before";
  else {
    const last = others.at(-1);
    if (last !== undefined) last.dataset.drop = "after";
  }
}
