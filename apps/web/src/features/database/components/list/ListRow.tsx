import { type MouseEvent, memo, useRef, useState } from "react";
import type { PropertyDefParsed, RowId } from "@tn/core/contracts";
import { type QueryRow, type Schema, getValue } from "@tn/core/domain";
import { useIsMobile } from "../../../../common/layout/useIsMobile.ts";
import { useLongPress } from "../../../../common/layout/useLongPress.ts";
import { type AnchorPoint, IconDrag } from "../../../../common/ui/index.ts";
import type { DbRef } from "../../selectors.ts";
import { RowActionMenu } from "../row-actions/RowActionMenu.tsx";
import { RowIcon } from "../row-actions/RowIcon.tsx";
import { RowTitleInput } from "../row-actions/RowTitleInput.tsx";
import type { DoneHow } from "../row-actions/typeAhead.ts";
import { ValueView } from "../values/ValueView.tsx";
import { rowTitle, visibleCardProps } from "../view-body/helpers.ts";
import { usePeekedMark } from "../view-body/usePeekedMark.ts";
import type { ListDrag } from "./useListDrag.ts";

export interface ListRowProps {
  /** What every row of the view shares. */
  view: {
    dbRef: DbRef;
    schema: Schema;
    /** The visible properties other than the title, in view order. */
    cols: PropertyDefParsed[];
    zone: string;
    onOpen: (rowId: RowId) => void;
  };
  row: QueryRow;
  drag: Pick<ListDrag, "start" | "lift" | "end">;
  /** Set while dragging: this is the dragged row, or the insertion line shows on this side of it. */
  mark: "dragging" | "before" | "after" | undefined;
  /** Set on a just-created row: its title is in edit mode until this is called. */
  onEditDone?: (how?: DoneHow, value?: string) => void;
}

/** One list line: icon and title on the left, the visible values on the right (below the title on a phone). */
export const ListRow = memo(function ListRow({ view, row, drag, mark, onEditDone }: ListRowProps) {
  const { dbRef, schema, cols, zone, onOpen } = view;
  const [menu, setMenu] = useState<{ anchor: HTMLElement | null; point: AnchorPoint | null } | null>(null);
  const mobile = useIsMobile();
  const ref = useRef<HTMLDivElement>(null);
  const none = useRef<HTMLElement>(null);
  const press = useRef({ x: 0, y: 0 });
  const peeked = usePeekedMark(row.id, ref);
  const openMenu = () => setMenu({ anchor: null, point: null });
  // Off a phone nothing listens, so desktop presses and clicks are never swallowed.
  const longPress = useLongPress(mobile ? ref : none, () => {
    if (onEditDone === undefined) drag.lift(row.id, press.current, openMenu);
  });
  const title = rowTitle(row, schema);
  const shown = visibleCardProps(row, cols, schema);
  const onContextMenu = (e: MouseEvent) => {
    e.preventDefault();
    longPress.onContextMenu(e);
    if (!mobile) setMenu({ anchor: null, point: { x: e.clientX, y: e.clientY } });
  };

  return (
    <div className={`list-item${mark === undefined ? "" : mark === "dragging" ? " is-dragging" : ` drop-${mark}`}`} data-list-row={row.id}>
      <button
        type="button"
        className="list-handle"
        aria-label="Row actions"
        title="Drag to move, click for actions"
        // A drag would blur a title still being typed.
        draggable={onEditDone === undefined}
        onDragStart={(e) => {
          if (onEditDone !== undefined) return e.preventDefault();
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", row.id);
          if (ref.current !== null) e.dataTransfer.setDragImage?.(ref.current, 0, 0);
          drag.start(row.id);
        }}
        onDragEnd={drag.end}
        onClick={(e) => setMenu({ anchor: e.currentTarget, point: null })}
      >
        <IconDrag size={12} />
      </button>
      <div
        ref={ref}
        className={`list-row${peeked ? " is-peeked" : ""}`}
        data-row-id={row.id}
        role="button"
        tabIndex={0}
        onPointerDown={(e) => {
          press.current = { x: e.clientX, y: e.clientY };
        }}
        onClick={() => onOpen(row.id)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
          e.preventDefault();
          onOpen(row.id);
        }}
        onContextMenu={onContextMenu}
      >
        <div className="list-title" data-col={0} tabIndex={-1}>
          <RowIcon rowId={row.id} />
          {onEditDone !== undefined ? (
            <RowTitleInput dbRef={dbRef} rowId={row.id} onDone={onEditDone} />
          ) : (
            <span className={`list-name${title === "" ? " is-empty" : ""}`}>{title || "Untitled"}</span>
          )}
        </div>
        {shown.length > 0 && (
          <div className="list-values">
            {shown.map((prop) => (
              <span key={prop.id} className={`list-value type-${prop.type}`} title={prop.name}>
                <ValueView def={prop} value={getValue(row, prop.id, schema)} zone={zone} />
              </span>
            ))}
          </div>
        )}
      </div>
      {menu !== null && (
        <RowActionMenu collectionId={dbRef.collectionId} rowId={row.id} anchor={menu.anchor} point={menu.point} onOpenPeek={onOpen} onClose={() => setMenu(null)} />
      )}
    </div>
  );
});
