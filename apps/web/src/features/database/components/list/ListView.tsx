import { useMemo } from "react";
import type { PropertyDefParsed, RowProps } from "@tn/core/contracts";
import type { QueryRow } from "@tn/core/domain";
import { useStableCallback } from "../../../../common/hooks/useStableCallback.ts";
import { IconPlus } from "../../../../common/ui/index.ts";
import { databaseSelectors } from "../../store.ts";
import { useDatabase } from "../../useStore.ts";
import { PendingRow } from "../row-actions/PendingRow.tsx";
import { useNewRow } from "../row-actions/useNewRow.ts";
import { FilteredEmpty, hasFilters } from "../view-body/FilteredEmpty.tsx";
import { groupExtra, newRowProps } from "../view-body/helpers.ts";
import type { ViewRendererProps } from "../view-body/types.ts";
import { ListGroup } from "./ListGroup.tsx";
import { ListRow } from "./ListRow.tsx";
import type { DragList } from "./useListDrag.ts";
import { useRowReorder } from "./useRowReorder.tsx";
import "./ListView.css";
import "./ListViewMobile.css";

/** Database list view: one line per page, optionally grouped, with a "New page" line per group. */
export function ListView({ dbRef, config, schema, ctx, onOpen }: ViewRendererProps) {
  const rows = useDatabase((s) => databaseSelectors.viewRows(s, dbRef, ctx));
  const groups = useDatabase((s) => databaseSelectors.groups(s, dbRef, ctx));
  const cols = useMemo(
    () => config.visible.map((id) => schema.get(id)).filter((p): p is PropertyDefParsed => p !== undefined && p.type !== "title"),
    [config.visible, schema],
  );
  const newRow = useNewRow(dbRef);
  const quick = useDatabase((s) => s.local[dbRef.viewId]?.quick);
  const open = useStableCallback(onOpen);
  const group = config.group;
  const lists: DragList[] =
    group === undefined ? [{ key: "", ids: rows.map((r) => r.id) }] : groups.map((g) => ({ key: g.key, ids: g.rows.map((r) => r.id) }));
  const { root, drag, rowDrag, markFor, dropGap, dialog } = useRowReorder({ dbRef, config, schema, groups, lists });
  const view = useMemo(() => ({ dbRef, schema, cols, zone: ctx.zone, onOpen: open }), [dbRef, schema, cols, ctx.zone, open]);

  const renderBody = (list: QueryRow[], key: string, extra: RowProps) => {
    // The groups' extra values differ, so they name the group's "New page" slot.
    const slot = JSON.stringify(extra);
    const gap = dropGap?.key === key ? dropGap.index : -1;
    return (
      <>
        {list.map((row, index) => (
          <ListRow
            key={row.id}
            view={view}
            row={row}
            drag={rowDrag}
            mark={markFor(row.id, key, { index, length: list.length })}
            onEditDone={row.id === newRow.editingId ? newRow.done : undefined}
          />
        ))}
        {newRow.pending
          .filter((e) => e.slot === slot)
          .map((entry) => (
            <PendingRow key={entry.key} entry={entry} submit={newRow.submit} type={newRow.type} list />
          ))}
        <button
          type="button"
          className={`list-new${gap === 0 && list.length === 0 ? " drop-before" : ""}`}
          aria-busy={newRow.busy}
          // A press must not blur a pending row: that would finish its title, or move this button away.
          onMouseDown={(e) => {
            if (newRow.pending.length > 0) e.preventDefault();
          }}
          onClick={(e) => newRow.create(newRowProps({ config, schema, ctx }, extra, quick), e.currentTarget, { slot, chain: true })}
        >
          <IconPlus size={14} /> New page
        </button>
      </>
    );
  };

  return (
    <div ref={root} className="list-view page-pad" onDragOver={drag.onDragOver} onDrop={drag.onDrop}>
      {rows.length === 0 && <FilteredEmpty dbRef={dbRef} config={config} />}
      {group === undefined ? (
        <div data-list-group="">{renderBody(rows, "", {})}</div>
      ) : (
        <>
          {groups.map((g) => (
            <ListGroup key={g.key} group={g} prop={schema.get(group.propertyId)}>
              {renderBody(g.rows, g.key, groupExtra(g, group.propertyId))}
            </ListGroup>
          ))}
          {groups.length === 0 && !hasFilters(config) && <div className="empty-view">No pages match this view</div>}
        </>
      )}
      <div className="list-count">
        <span className="muted">Count</span> {rows.length}
      </div>
      {dialog}
    </div>
  );
}
