import type { PropertyDefParsed, PropertyId, RowProps } from "@tn/core/contracts";
import type { Group } from "@tn/core/domain";
import { IconPlus } from "../../../../common/ui/index.ts";
import { Pill } from "../values/Pill.tsx";
import { StatusPill } from "../values/StatusPill.tsx";
import { PendingRow } from "../row-actions/PendingRow.tsx";
import type { NewRow, PendingEntry } from "../row-actions/useNewRow.ts";
import { useDatabase } from "../../useStore.ts";
import { newRowProps } from "../view-body/helpers.ts";
import type { ViewRendererProps } from "../view-body/types.ts";
import { BoardCard } from "./BoardCard.tsx";
import { type BoardDrag, dropMark, gapAt } from "./dnd.ts";

export interface BoardColumnProps {
  view: ViewRendererProps;
  propertyId: PropertyId;
  group: Group;
  cardProps: PropertyDefParsed[];
  drag: BoardDrag;
  newRow: NewRow;
}

/** What a card added to this column starts with. Under "No Status" an explicit null beats the status default, so it stays put. */
function columnExtra(group: Group, propertyId: PropertyId, type: string | undefined): RowProps {
  if (group.value !== undefined) return { [propertyId]: group.value };
  return group.key === "__empty" && type === "status" ? { [propertyId]: null } : {};
}

/** One board column: a group heading, its cards, and a "New page" that starts with the group's value. */
export function BoardColumn({ view, propertyId, group, cardProps, drag, newRow }: BoardColumnProps) {
  const { config, schema, ctx } = view;
  const quick = useDatabase((s) => s.local[view.dbRef.viewId]?.quick);
  const groupProp = schema.get(propertyId);
  const color = group.option ? group.option.color : "default";
  const extra = columnExtra(group, propertyId, groupProp?.type);
  const isOver = drag.over?.key === group.key;
  const line = dropMark(group, drag);
  const heading = group.option ? (
    groupProp?.type === "status" ? <StatusPill option={group.option} /> : <Pill option={group.option} />
  ) : (
    <span className="t-group-none">{group.label ?? `No ${groupProp?.name ?? "group"}`}</span>
  );

  const pending = newRow.pending.filter((e) => e.slot === group.key);
  const pendingCard = (entry: PendingEntry) => <PendingRow key={entry.key} entry={entry} submit={newRow.submit} type={newRow.type} />;

  return (
    <div
      className={`b-col board-column--${color}${isOver ? " drop-target" : ""}`}
      data-group={group.key}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        drag.hover({ key: group.key, index: gapAt(e.currentTarget, e.clientY, drag.dragId) });
      }}
      onDragLeave={(e) => {
        const related = e.relatedTarget;
        if (!(related instanceof Node) || !e.currentTarget.contains(related)) drag.hover(null);
      }}
      onDrop={(e) => {
        e.preventDefault();
        drag.drop({ key: group.key, index: gapAt(e.currentTarget, e.clientY, drag.dragId) });
      }}
    >
      <div className="b-head">
        {heading}
        <span className="b-count">{group.rows.length}</span>
        <span className="b-head-actions">
          <button
            type="button"
            className="icon-btn"
            aria-label="New page in group"
            aria-busy={newRow.busy}
            onClick={(e) => newRow.create(newRowProps({ config, schema, ctx }, extra, quick), e.currentTarget, { slot: group.key, afterRowId: null })}
          >
            <IconPlus size={14} />
          </button>
        </span>
      </div>
      <div className="b-cards">
        {pending.filter((e) => e.afterRowId === null).map(pendingCard)}
        {group.rows.map((row) => (
          <BoardCard key={row.id} view={view} row={row} groupBy={propertyId} cardProps={cardProps} dragging={drag.dragId === row.id} mark={line?.rowId === row.id ? line.mark : undefined} drag={drag} onEditDone={row.id === newRow.editingId ? newRow.done : undefined} />
        ))}
        {pending.filter((e) => e.afterRowId === undefined).map(pendingCard)}
        <button
          type="button"
          className="b-new"
          aria-busy={newRow.busy}
          onMouseDown={(e) => {
            if (newRow.pending.length > 0) e.preventDefault();
          }}
          onClick={(e) => newRow.create(newRowProps({ config, schema, ctx }, extra, quick), e.currentTarget, { slot: group.key, chain: true })}
        >
          <IconPlus size={14} /> New page
        </button>
      </div>
    </div>
  );
}
