// Drag-to-reorder of rows, shared by the list and table views.
import { type ReactNode, useMemo, useRef, useState } from "react";
import type { RowId, RowProps, ViewConfigParsed } from "@tn/core/contracts";
import type { Group, Schema } from "@tn/core/domain";
import { useStableCallback } from "../../../../common/hooks/useStableCallback.ts";
import { undoStack } from "../../../../common/undo/index.ts";
import type { DbRef } from "../../selectors.ts";
import { databaseActions } from "../../store.ts";
import { removeSorting } from "../view-body/removeSorting.ts";
import { RemoveSortDialog } from "../board/RemoveSortDialog.tsx";
import { type DragList, type DropPlan, planDrop, useListDrag } from "./useListDrag.ts";

export type RowMark = "dragging" | "before" | "after" | undefined;

interface ReorderView {
  dbRef: DbRef;
  config: ViewConfigParsed;
  schema: Schema;
  groups: Group[];
  /** The rows as drawn: one list per group, or the one list "". */
  lists: DragList[];
}

export function useRowReorder({ dbRef, config, schema, groups, lists }: ReorderView) {
  const root = useRef<HTMLDivElement>(null);
  /** A reorder that waits for the answer to "remove sorting?". */
  const [unsorting, setUnsorting] = useState<DropPlan | null>(null);
  const group = config.group;

  const move = (plan: DropPlan, anchored: boolean, alsoUndo?: () => void) => {
    const props: RowProps = plan.sameGroup || group === undefined ? {} : { [group.propertyId]: groups.find((g) => g.key === plan.key)?.value ?? null };
    const anchors = anchored ? { afterRowId: plan.afterRowId, beforeRowId: plan.beforeRowId } : { afterRowId: null, beforeRowId: null };
    databaseActions.moveRow(plan.rowId, { ...anchors, props }, alsoUndo === undefined ? undefined : { alsoUndo });
  };
  const drag = useListDrag(root, lists, (plan) => {
    // A sorted view places the row itself: only the group's value can change, or the sort has to go.
    if (config.sorts.length === 0) move(plan, true);
    else if (plan.sameGroup) setUnsorting(plan);
    else move(plan, false);
  });
  // Stable for the memoized rows.
  const start = useStableCallback(drag.start);
  const lift = useStableCallback(drag.lift);
  const end = useStableCallback(drag.end);
  const rowDrag = useMemo(() => ({ start, lift, end }), [start, lift, end]);
  // No line where letting go would move nothing.
  const dropGap = drag.dragId !== null && drag.gap !== null && planDrop(lists, drag.dragId, drag.gap) !== null ? drag.gap : null;
  const markFor = (rowId: RowId, key: string, { index, length }: { index: number; length: number }): RowMark => {
    if (rowId === drag.dragId) return "dragging";
    const gap = dropGap?.key === key ? dropGap.index : -1;
    if (gap === index) return "before";
    return gap === length && index === length - 1 ? "after" : undefined;
  };

  const removeSort = () => {
    const plan = unsorting;
    setUnsorting(null);
    if (plan === null) return;
    // A move to where the row already is in the manual order pushes no undo, so the sort gets its own entry;
    // the move's undo, when there is one, takes that entry's place.
    const restore = removeSorting(dbRef.viewId, { config, schema }, plan.rowId);
    move(plan, true, () => {
      undoStack.remove(restore);
      void restore.run();
    });
  };
  const dialog: ReactNode =
    unsorting === null ? null : (
      <RemoveSortDialog names={config.sorts.flatMap((s) => schema.get(s.propertyId)?.name ?? [])} onKeep={() => setUnsorting(null)} onRemove={removeSort} />
    );

  return { root, drag, rowDrag, markFor, dropGap, dialog };
}
