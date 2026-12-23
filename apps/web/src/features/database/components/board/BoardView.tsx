import { useEffect, useState } from "react";
import type { PropertyDefParsed, PropertyId, RowId } from "@tn/core/contracts";
import { GROUPABLE_TYPES } from "@tn/core/domain";
import { undoStack } from "../../../../common/undo/index.ts";
import { databaseActions, databaseSelectors } from "../../store.ts";
import { useDatabase } from "../../useStore.ts";
import { useNewRow } from "../row-actions/useNewRow.ts";
import { stickHeader } from "../table/useStickyHeader.ts";
import type { ViewRendererProps } from "../view-body/types.ts";
import { FilteredEmpty } from "../view-body/FilteredEmpty.tsx";
import { ViewSetup } from "../view-body/ViewSetup.tsx";
import { removeSorting } from "../view-body/removeSorting.ts";
import { BoardColumn } from "./BoardColumn.tsx";
import { type BoardDrag, type DropTarget, planDrop } from "./dnd.ts";
import { RemoveSortDialog } from "./RemoveSortDialog.tsx";
import { scrollTowards, scrollerOf } from "./touchGhost.ts";
import type { RowAnchors } from "../../actions.ts";
import { useIsMobile } from "../../../../common/layout/useIsMobile.ts";
import "./BoardView.css";
import "./BoardColors.css";

/** Card size (medium at most on a phone), card layout and column colouring, as classes. */
function boardClasses(config: ViewRendererProps["config"], mobile: boolean): string {
  const size = config.cardSize ?? "medium";
  const classes = ["board", `size-${mobile && size === "large" ? "medium" : size}`];
  if (config.cardLayout === "compact") classes.push("compact");
  if (config.colorColumns === true) classes.push("colored");
  return classes.join(" ");
}

/**
 * Kanban board: one column per option of the group property. Dropping a card sets that property to the column's value
 * and places it in the database's manual order.
 */
export function BoardView(view: ViewRendererProps) {
  const { dbRef, config, schema, ctx } = view;
  const groups = useDatabase((s) => databaseSelectors.groups(s, dbRef, ctx));
  const rows = useDatabase((s) => databaseSelectors.viewRows(s, dbRef, ctx));
  const [dragId, setDragId] = useState<RowId | null>(null);
  const [over, setOver] = useState<DropTarget | null>(null);
  const [reorder, setReorder] = useState<({ rowId: RowId } & RowAnchors) | null>(null);
  const mobile = useIsMobile();
  const newRow = useNewRow(dbRef);
  // State, not a ref: the element is remounted when ViewSetup swaps in and out, with the same columns.
  const [board, setBoard] = useState<HTMLDivElement | null>(null);
  // A property with no options and no rows has no groups: the "No <property>" column still offers "New page".
  const shown = groups.length > 0 ? groups : [{ key: "__empty", rows: [] }];
  const columns = shown.map((g) => g.key).join("\n");
  // Column headings stay under the top bar while their cards scroll.
  useEffect(() => {
    const heads = board?.querySelectorAll<HTMLElement>(".b-head") ?? [];
    const stops = [...heads].map((head) => stickHeader(head, ".view-board"));
    return () => stops.forEach((stop) => stop());
  }, [board, columns]);

  // Native drag auto-scroll stops at the board's sideways scroller, so the page is scrolled up and down by hand.
  useEffect(() => {
    if (board === null || dragId === null) return;
    const scroll = (e: DragEvent) => void scrollTowards(scrollerOf(board, "y"), "y", { x: e.clientX, y: e.clientY });
    document.addEventListener("dragover", scroll);
    return () => document.removeEventListener("dragover", scroll);
  }, [board, dragId]);

  const group = config.group;
  const groupType = group === undefined ? undefined : schema.get(group.propertyId)?.type;
  if (group === undefined || groupType === undefined || !GROUPABLE_TYPES.has(groupType)) {
    const pick = (id: PropertyId) =>
      databaseActions.updateView(dbRef.viewId, (c) => ({ ...c, group: { propertyId: id, hideEmpty: false, sort: "manual" } }));
    return (
      <ViewSetup
        message="Pick a property to group the board by"
        collectionId={dbRef.collectionId}
        schema={schema}
        types={["select", "status"]}
        add={{ label: "Add a select property", name: "Select" }}
        onPick={pick}
      />
    );
  }

  const cardProps = config.visible
    .map((id) => schema.get(id))
    .filter((p): p is PropertyDefParsed => p !== undefined && p.type !== "title");
  const drag: BoardDrag = {
    dragId,
    over,
    start: setDragId,
    end: () => {
      setDragId(null);
      setOver(null);
    },
    hover: (next) => setOver((cur) => (cur?.key === next?.key && cur?.index === next?.index ? cur : next)),
    drop: (target) => {
      setDragId(null);
      setOver(null);
      if (dragId === null) return;
      const plan = planDrop({ groups: shown, rowId: dragId, target, propertyId: group.propertyId, sorted: config.sorts.length > 0 });
      if (plan.kind === "patch") databaseActions.patchRow(dragId, plan.props);
      else if (plan.kind === "move") databaseActions.moveRow(dragId, plan.request);
      else if (plan.kind === "confirm") setReorder({ rowId: dragId, ...plan.request });
    },
  };

  const removeSort = () => {
    if (reorder === null) return;
    const { rowId, ...anchors } = reorder;
    setReorder(null);
    // A move that pushes no undo (already in place, or refused) still leaves the sort one to come back by;
    // the move's undo, when there is one, takes that entry's place.
    const restore = removeSorting(dbRef.viewId, { config, schema }, rowId);
    databaseActions.moveRow(rowId, anchors, {
      alsoUndo: () => {
        undoStack.remove(restore);
        void restore.run();
      },
    });
  };


  return (
    <>
      {rows.length === 0 && (
        <div className="page-pad-left">
          <FilteredEmpty dbRef={dbRef} config={config} />
        </div>
      )}
      <div ref={setBoard} className={boardClasses(config, mobile)}>
        {shown.map((g) => (
          <BoardColumn key={g.key} view={view} propertyId={group.propertyId} group={g} cardProps={cardProps} drag={drag} newRow={newRow} />
        ))}
      </div>
      {reorder !== null && (
        <RemoveSortDialog
          names={config.sorts.flatMap((s) => schema.get(s.propertyId)?.name ?? [])}
          onKeep={() => setReorder(null)}
          onRemove={removeSort}
        />
      )}
    </>
  );
}
