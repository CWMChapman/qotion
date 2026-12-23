import { memo, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { PropertyDefParsed, RowId } from "@tn/core/contracts";
import { type AnchorPoint, IconArrowUpRight, IconDrag, IconPlus } from "../../../../common/ui/index.ts";
import type { DbRef } from "../../selectors.ts";
import { RowActionMenu } from "../row-actions/RowActionMenu.tsx";
import { RowIcon } from "../row-actions/RowIcon.tsx";
import { RowTitleInput } from "../row-actions/RowTitleInput.tsx";
import { BoundValue } from "../values/BoundValue.tsx";
import { PeekedRowContext } from "../view-body/types.ts";
import type { DoneHow } from "../row-actions/typeAhead.ts";
import type { ListDrag } from "../list/useListDrag.ts";
import type { RowMark } from "../list/useRowReorder.tsx";
import { useRowTouch } from "./useRowTouch.ts";
import "./TableRow.css";

/** The column geometry every row of a table shares; one object, so memo equality holds until a column changes. */
export interface TableRowLayout {
  cols: PropertyDefParsed[];
  /** One width per column of `cols`. */
  widths: number[];
  totalWidth: number;
}

export interface TableRowProps {
  dbRef: DbRef;
  rowId: RowId;
  layout: TableRowLayout;
  onOpen: (rowId: RowId) => void;
  /** Inserts a row directly below this one. */
  onAddBelow: (rowId: RowId, button: HTMLElement) => void;
  selected: boolean;
  drag: Pick<ListDrag, "start" | "end">;
  /** Set while dragging: this is the dragged row, or the insertion line shows on this side of it. */
  mark: RowMark;
  /** `range` is a shift-click: select everything from the last pick to here. */
  onSelect: (rowId: RowId, range: boolean) => void;
  /** Set on a just-created row: its title cell is in edit mode until this is called. */
  onEditDone?: (how?: DoneHow, value?: string) => void;
}

/** One table row: a bound value per visible property, the hover "+" and handle left of it, OPEN in the title cell. */
export const TableRow = memo(function TableRow({ dbRef, rowId, layout, onOpen, onAddBelow, selected, onSelect, onEditDone, drag, mark }: TableRowProps) {
  const { cols, widths, totalWidth } = layout;
  const [menuState, setMenuState] = useState<{ anchor: HTMLElement | null; point: AnchorPoint | null } | null>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const peekStore = useContext(PeekedRowContext);
  const peeked = useSyncExternalStore(peekStore.subscribe, () => peekStore.get() === rowId);
  useEffect(() => {
    const row = rowRef.current;
    if (!peeked || !row) return;
    // Vertical only: the row is wider than the table's scroller, so "nearest" would also move it sideways.
    const scroller = row.closest(".table-scroll");
    const left = scroller?.scrollLeft ?? 0;
    row.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    if (scroller) scroller.scrollLeft = left;
  }, [peeked]);
  const touch = useRowTouch(rowRef, { rowId, onOpen, editing: onEditDone !== undefined, openMenu: () => {
    // A held touch has no pointer position here; the menu and what it opens sit on the row.
    const rect = rowRef.current?.getBoundingClientRect();
    setMenuState({ anchor: null, point: rect === undefined ? null : { x: rect.left, y: rect.top, height: rect.height } });
  } });

  return (
    <div
      ref={rowRef}
      className={`t-row t-body${peeked ? " is-peeked" : ""}${selected ? " is-selected" : ""}${mark === undefined ? "" : mark === "dragging" ? " is-dragging" : ` drop-${mark}`}`}
      data-row-id={rowId}
      data-list-row={rowId}
      style={{ width: totalWidth }}
      onPointerDownCapture={touch.onPointerDownCapture}
      onContextMenu={(e) => {
        e.preventDefault();
        touch.onContextMenu(e);
        setMenuState({ anchor: null, point: { x: e.clientX, y: e.clientY } });
      }}
    >
      <div className="row-gutter">
        <button
          type="button"
          className="row-add-btn"
          aria-label="Add row below"
          title="Add a row below"
          onClick={(e) => {
            e.stopPropagation();
            onAddBelow(rowId, e.currentTarget);
          }}
        >
          <IconPlus size={12} />
        </button>
        <button
          type="button"
          className="row-handle-btn"
          aria-label="Row actions"
          title="Drag to move, click for actions"
          // A drag would blur a title still being typed.
          draggable={onEditDone === undefined}
          onDragStart={(e) => {
            if (onEditDone !== undefined) return e.preventDefault();
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", rowId);
            if (rowRef.current !== null) e.dataTransfer.setDragImage?.(rowRef.current, 0, 0);
            drag.start(rowId);
          }}
          onDragEnd={drag.end}
          onClick={(e) => {
            e.stopPropagation();
            setMenuState({ anchor: e.currentTarget, point: null });
          }}
        >
          <IconDrag size={12} />
        </button>
        <input
          type="checkbox"
          className="row-select"
          aria-label="Select row"
          checked={selected}
          // onClick, not onChange: it carries the shift key.
          onChange={() => undefined}
          onClick={(e) => {
            e.stopPropagation();
            onSelect(rowId, e.shiftKey);
          }}
        />
      </div>
      {cols.map((prop, index) => (
        <div key={prop.id} className={`t-cell t-${prop.type}`} style={{ width: widths[index] }} data-col={index} tabIndex={-1} onClickCapture={prop.type === "title" ? touch.onTitleClick : undefined}>
          {prop.type === "title" && <RowIcon rowId={rowId} />}
          {prop.type === "title" && onEditDone !== undefined ? (
            <RowTitleInput dbRef={dbRef} rowId={rowId} onDone={onEditDone} />
          ) : (
            <BoundValue dbRef={dbRef} rowId={rowId} propertyId={prop.id} variant="cell" placeholder={prop.type === "title" ? "Untitled" : undefined} />
          )}
          {prop.type === "title" && (
            <button type="button" className="open-btn" onClick={() => onOpen(rowId)}>
              <IconArrowUpRight size={11} /> OPEN
            </button>
          )}
        </div>
      ))}
      {menuState !== null && (
        <RowActionMenu
          collectionId={dbRef.collectionId}
          rowId={rowId}
          anchor={menuState.anchor}
          point={menuState.point}
          onOpenPeek={onOpen}
          onClose={() => setMenuState(null)}
        />
      )}
    </div>
  );
});
