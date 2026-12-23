import { type PointerEvent, useRef } from "react";
import type { PropertyDefParsed, ViewId } from "@tn/core/contracts";
import { PropIcon, useAnchor } from "../../../../common/ui/index.ts";
import type { DbRef } from "../../selectors.ts";
import { useDatabase } from "../../useStore.ts";
import { AddPropertyButton } from "../property-editor/AddPropertyButton.tsx";
import { PropertyMenu } from "../property-editor/PropertyMenu.tsx";
import { moveColumn } from "../property-editor/propertyOps.ts";
import { type ColumnDrag, useColumnDrag } from "./useColumnDrag.ts";
import { useStickyHeader } from "./useStickyHeader.ts";
import "./TableHeaderAdd.css";

export interface TableHeaderProps {
  cols: PropertyDefParsed[];
  viewId: ViewId;
  widthOf: (prop: PropertyDefParsed) => number;
  totalWidth: number;
  onResize: (e: PointerEvent, prop: PropertyDefParsed) => void;
}

/** Column header row: property menu, drag to reorder, drag to resize, "+" to add; stays on screen while the page scrolls. */
export function TableHeader({ cols, viewId, widthOf, totalWidth, onResize }: TableHeaderProps) {
  const ref = useStickyHeader();
  const collectionId = useDatabase((s) => s.views[viewId]?.collectionId);
  const drag = useColumnDrag(collectionId === undefined ? undefined : { collectionId, viewId }, cols);
  return (
    <div ref={ref} className="t-row t-head" data-list-head="" style={{ minWidth: totalWidth }}>
      {collectionId !== undefined && (
        <>
          {/* The drag measures its parent's children, so the "+" stays outside this wrapper. */}
          <div className="t-head-cols">
            {cols.map((prop, index) => (
              <HeaderCell
                key={prop.id}
                prop={prop}
                dbRef={{ collectionId, viewId }}
                width={widthOf(prop)}
                drag={drag}
                drop={drag.dropAt === index ? " drop-before" : drag.dropAt === cols.length && index === cols.length - 1 ? " drop-after" : ""}
                onResize={(e) => onResize(e, prop)}
                onNudge={(by) => nudge({ collectionId, viewId }, cols, { index, by })}
              />
            ))}
          </div>
          <div className="t-hadd" title="Add property">
            <AddPropertyButton dbRef={{ collectionId, viewId }} />
          </div>
        </>
      )}
    </div>
  );
}

/** Alt+Left / Alt+Right on a header: the column swaps places with its neighbour. */
function nudge(dbRef: DbRef, cols: readonly PropertyDefParsed[], move: { index: number; by: -1 | 1 }): void {
  const { index, by } = move;
  const id = cols[index]?.id;
  if (id === undefined || index + by < 0 || index + by >= cols.length) return;
  moveColumn(dbRef, id, cols[by < 0 ? index - 1 : index + 2]?.id);
}

/** Marks a header whose menu the pointer opened: focus returned to it on close draws no ring. Tab ends the mark. */
function markPointerOpen(cell: HTMLElement): void {
  cell.dataset["pointerOpen"] = "";
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Tab") return;
    delete cell.dataset["pointerOpen"];
    window.removeEventListener("keydown", onKey, true);
  };
  window.addEventListener("keydown", onKey, true);
}

interface HeaderCellProps {
  prop: PropertyDefParsed;
  dbRef: DbRef;
  width: number;
  drag: ColumnDrag;
  drop: string;
  onResize: (e: PointerEvent) => void;
  /** Alt+Left (-1) or Alt+Right (1): move the column one place. */
  onNudge: (by: -1 | 1) => void;
}

function HeaderCell({ prop, dbRef, width, drag, drop, onResize, onNudge }: HeaderCellProps) {
  const anchor = useAnchor();
  const dragged = useRef(false);

  return (
    <div
      className={`t-cell t-hcell${prop.type === "title" ? " t-htitle" : ""}${drop}`}
      style={{ width }}
      role="button"
      tabIndex={0}
      aria-haspopup="menu"
      onPointerDown={(e) => {
        dragged.current = false;
        // The menu is a portal: its events bubble here without being inside the cell.
        if (!(e.target instanceof Node && e.currentTarget.contains(e.target))) return;
        markPointerOpen(e.currentTarget);
        drag.start(e, prop.id, () => (dragged.current = true));
      }}
      onBlur={(e) => {
        // Focus moving into the open menu keeps the mark; leaving a closed header drops it.
        if (e.target === e.currentTarget && !anchor.isOpen) delete e.currentTarget.dataset["pointerOpen"];
      }}
      onClick={(e) => !dragged.current && anchor.toggle(e)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        delete e.currentTarget.dataset["pointerOpen"];
        if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
          e.preventDefault();
          onNudge(e.key === "ArrowLeft" ? -1 : 1);
          return;
        }
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        anchor.toggle(e);
      }}
    >
      <span className="t-hicon">
        <PropIcon type={prop.type} />
      </span>
      <span className="t-hname">{prop.name}</span>
      <span
        className="t-resizer"
        onPointerDown={(e) => {
          e.stopPropagation();
          onResize(e);
        }}
        onClick={(e) => e.stopPropagation()}
      />
      {anchor.isOpen && <PropertyMenu dbRef={dbRef} propertyId={prop.id} anchor={anchor.anchor} variant="header" onClose={anchor.close} />}
    </div>
  );
}
