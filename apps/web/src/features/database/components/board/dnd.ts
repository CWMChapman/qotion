import type { PropertyId, RowId, RowProps } from "@tn/core/contracts";
import type { Group } from "@tn/core/domain";
import type { MoveRowRequest, RowAnchors } from "../../actions.ts";

/** A gap in a column: `index` counts the column's cards without the dragged one. */
export interface DropTarget {
  key: string;
  index: number;
}

/** Drag state of the board, owned by BoardView. Mouse (HTML5) and touch drags both end in `drop`. */
export interface BoardDrag {
  dragId: RowId | null;
  over: DropTarget | null;
  start: (rowId: RowId) => void;
  end: () => void;
  hover: (target: DropTarget | null) => void;
  drop: (target: DropTarget) => void;
}

/** The gap of `column` under the pointer height `y`: before the first card whose middle is below it. */
export function gapAt(column: Element, y: number, dragId: RowId | null): number {
  const cards = [...column.querySelectorAll<HTMLElement>(".b-card[data-row-id]")].filter((c) => c.dataset["rowId"] !== dragId);
  const at = cards.findIndex((card) => {
    const box = card.getBoundingClientRect();
    return box.top + box.height / 2 > y;
  });
  return at < 0 ? cards.length : at;
}

export type DropPlan =
  | { kind: "none" }
  | { kind: "patch"; props: RowProps }
  | { kind: "move"; request: MoveRowRequest }
  /** A reorder within a group of a sorted view: the sort has to go first. */
  | { kind: "confirm"; request: RowAnchors };

export interface Drop {
  groups: readonly Group[];
  rowId: RowId;
  target: DropTarget;
  propertyId: PropertyId;
  sorted: boolean;
}

/** The cards on either side of the gap, the dragged one left out. */
function anchorsAt(groups: readonly Group[], rowId: RowId, { key, index }: DropTarget): RowAnchors {
  const others = (groups.find((g) => g.key === key)?.rows ?? []).filter((r) => r.id !== rowId);
  return { afterRowId: others[index - 1]?.id ?? null, beforeRowId: others[index]?.id ?? null };
}

/** What a drop writes (design D5/D6). */
export function planDrop({ groups, rowId, target, propertyId, sorted }: Drop): DropPlan {
  const from = groups.find((g) => g.rows.some((r) => r.id === rowId));
  if (from === undefined) return { kind: "none" };
  const anchors = anchorsAt(groups, rowId, target);
  if (from.key === target.key) {
    if (from.rows.findIndex((r) => r.id === rowId) === target.index) return { kind: "none" };
    return { kind: sorted ? "confirm" : "move", request: anchors };
  }
  const props: RowProps = { [propertyId]: target.key === "__empty" ? null : (groups.find((g) => g.key === target.key)?.value ?? target.key) };
  // A sort places the card itself, and an empty column has no neighbour to place it by.
  const placed = !sorted && (anchors.afterRowId !== null || anchors.beforeRowId !== null);
  return placed ? { kind: "move", request: { ...anchors, props } } : { kind: "patch", props };
}

export type DropMark = "drop-before" | "drop-after";

/** The card carrying the drop line: the one now at the gap, else the last one (below it). */
export function dropMark(group: Group, { dragId, over }: BoardDrag): { rowId: RowId; mark: DropMark } | undefined {
  if (dragId === null || over?.key !== group.key) return undefined;
  const others = group.rows.filter((r) => r.id !== dragId);
  const at = others[over.index];
  if (at !== undefined) return { rowId: at.id, mark: "drop-before" };
  const last = others.at(-1);
  return last === undefined ? undefined : { rowId: last.id, mark: "drop-after" };
}
