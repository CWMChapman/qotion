import { useRef, useState } from "react";
import type { PropertyDefParsed, PropertyId } from "@tn/core/contracts";
import type { QueryRow } from "@tn/core/domain";
import { useIsMobile } from "../../../../common/layout/useIsMobile.ts";
import { type AnchorPoint, IconMore } from "../../../../common/ui/index.ts";
import { RowActionMenu } from "../row-actions/RowActionMenu.tsx";
import { RowIcon } from "../row-actions/RowIcon.tsx";
import { RowTitleInput } from "../row-actions/RowTitleInput.tsx";
import { BoundValue } from "../values/BoundValue.tsx";
import { rowTitle, visibleCardProps } from "../view-body/helpers.ts";
import type { ViewRendererProps } from "../view-body/types.ts";
import { BoardCardMenu } from "./BoardCardMenu.tsx";
import type { BoardDrag, DropMark } from "./dnd.ts";
import { BoardCardPreview } from "./BoardCardPreview.tsx";
import { useTouchDrag } from "./useTouchDrag.ts";
import { usePeekedMark } from "../view-body/usePeekedMark.ts";

export interface BoardCardProps {
  view: ViewRendererProps;
  row: QueryRow;
  /** The property the board is grouped by. */
  groupBy: PropertyId;
  cardProps: PropertyDefParsed[];
  dragging: boolean;
  /** Where the drop line goes while a card is dragged over this column. */
  mark?: DropMark | undefined;
  drag: BoardDrag;
  /** Set on a just-created card: its title is an input until this is called. */
  onEditDone?: () => void;
}

/** Draggable card in a board column: the page preview, the row title and its visible, non-empty properties. */
export function BoardCard({ view, row, groupBy, cardProps, dragging, mark, drag, onEditDone }: BoardCardProps) {
  const { dbRef, schema, onOpen } = view;
  const title = rowTitle(row, schema);
  const [menuState, setMenuState] = useState<{ anchor: HTMLElement | null; point: AnchorPoint | null } | null>(null);

  const mobile = useIsMobile();
  const card = useRef<HTMLDivElement>(null);
  const peeked = usePeekedMark(row.id, card);
  const draggable = !mobile && onEditDone === undefined;
  // The desktop menu (wide touch screens) needs the card to place itself against; the phone sheet ignores it.
  const touchMenu = useTouchDrag(card, {
    rowId: row.id,
    drag,
    native: draggable,
    enabled: onEditDone === undefined,
    onHold: () => setMenuState({ anchor: card.current, point: null }),
  });

  return (
    <div
      ref={card}
      className={`b-card${dragging ? " dragging" : ""}${peeked ? " is-peeked" : ""}${mark === undefined ? "" : ` ${mark}`}`}
      data-row-id={row.id}
      draggable={draggable}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", row.id);
        drag.start(row.id);
      }}
      onDragEnd={drag.end}
      onClick={() => onOpen(row.id)}
      tabIndex={0}
      onKeyDown={(e) => {
        // Keys from the card's own controls (menu button, title input) are theirs.
        if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        onOpen(row.id);
      }}
      onContextMenu={(e) => {
        // A finger's long press is handled by the touch drag.
        if (touchMenu(e)) return;
        e.preventDefault();
        setMenuState({ anchor: null, point: { x: e.clientX, y: e.clientY } });
      }}
    >
      <BoardCardPreview rowId={row.id} config={view.config} />
      <div className="b-card-head">
        <div className="b-title">
          <RowIcon rowId={row.id} />
          <span className="b-name">
            {onEditDone !== undefined ? (
              <RowTitleInput dbRef={dbRef} rowId={row.id} onDone={onEditDone} />
            ) : (
              title || <span className="placeholder">Untitled</span>
            )}
          </span>
        </div>
        <button
          type="button"
          className="b-card-menu"
          aria-label="Card actions"
          title="Card actions"
          onClick={(e) => {
            e.stopPropagation();
            setMenuState({ anchor: e.currentTarget, point: null });
          }}
        >
          <IconMore size={14} />
        </button>
      </div>
      <div className="b-props">
        {visibleCardProps(row, cardProps, schema).map((prop) => (
          <span key={prop.id} className={`b-prop b-${prop.type}`}>
            <BoundValue dbRef={dbRef} rowId={row.id} propertyId={prop.id} variant="card" />
          </span>
        ))}
      </div>
      {menuState !== null && mobile && <BoardCardMenu view={view} row={row} groupBy={groupBy} onClose={() => setMenuState(null)} />}
      {menuState !== null && !mobile && (
        <RowActionMenu
          collectionId={dbRef.collectionId}
          rowId={row.id}
          anchor={menuState.anchor}
          point={menuState.point}
          onOpenPeek={onOpen}
          onClose={() => setMenuState(null)}
        />
      )}
    </div>
  );
}
