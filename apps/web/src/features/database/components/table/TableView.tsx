import { Fragment, useMemo } from "react";
import type { PropertyDefParsed, RowId, RowProps } from "@tn/core/contracts";
import { type QueryRow } from "@tn/core/domain";
import { useStableCallback } from "../../../../common/hooks/useStableCallback.ts";
import { IconPlus } from "../../../../common/ui/index.ts";
import { databaseSelectors } from "../../store.ts";
import { useDatabase } from "../../useStore.ts";
import { PendingRow } from "../row-actions/PendingRow.tsx";
import { type PendingEntry, useNewRow } from "../row-actions/useNewRow.ts";
import { FilteredEmpty, hasFilters } from "../view-body/FilteredEmpty.tsx";
import { groupExtra, newRowProps } from "../view-body/helpers.ts";
import type { ViewRendererProps } from "../view-body/types.ts";
import { SelectionBar } from "./SelectionBar.tsx";
import { TableFooter } from "./TableFooter.tsx";
import { TableGroup } from "./TableGroup.tsx";
import { TableHeader } from "./TableHeader.tsx";
import { TableRow } from "./TableRow.tsx";
import type { DragList } from "../list/useListDrag.ts";
import { useRowReorder } from "../list/useRowReorder.tsx";
import { onCellKeys } from "./cellKeys.ts";
import { useColumnWidths } from "./useColumnWidths.ts";
import { useRowSelection } from "./useRowSelection.ts";
import { useScrollFade } from "./useScrollFade.ts";
import "./TableView.css";
import "./TableViewMobile.css";

/** Database table view: resizable columns, sortable headers, optional grouping, and a "New page" row per group. */
export function TableView({ dbRef, config, schema, ctx, onOpen }: ViewRendererProps) {
  const rows = useDatabase((s) => databaseSelectors.viewRows(s, dbRef, ctx));
  const groups = useDatabase((s) => databaseSelectors.groups(s, dbRef, ctx));
  const cols = useMemo(() => config.visible.map((id) => schema.get(id)).filter((p): p is PropertyDefParsed => p !== undefined), [config.visible, schema]);
  const { widthOf, totalWidth, startResize } = useColumnWidths(dbRef.viewId, config, cols);
  const newRow = useNewRow(dbRef);
  const quick = useDatabase((s) => s.local[dbRef.viewId]?.quick);
  // Rows are memoized: they get the widths and callbacks in a form that only changes when the values do.
  const widthList = cols.map(widthOf).join(" ");
  const widths = useMemo(() => widthList.split(" ").map(Number), [widthList]);
  const layout = useMemo(() => ({ cols, widths, totalWidth }), [cols, widths, totalWidth]);
  const group = config.group;
  const open = useStableCallback(onOpen);
  const scroller = useScrollFade();
  const addBelow = useStableCallback((rowId: RowId, button: HTMLElement) => {
    const group = groups.find((g) => g.rows.some((r) => r.id === rowId));
    newRow.create(newRowProps({ config, schema, ctx }, groupExtra(group, config.group?.propertyId), quick), button, { afterRowId: rowId });
  });
  const selection = useRowSelection(group === undefined ? rows : groups.flatMap((g) => g.rows));
  const lists: DragList[] =
    group === undefined ? [{ key: "", ids: rows.map((r) => r.id) }] : groups.map((g) => ({ key: g.key, ids: g.rows.map((r) => r.id) }));
  const { root, drag, rowDrag, markFor, dialog } = useRowReorder({ dbRef, config, schema, groups, lists });
  const header = <TableHeader cols={cols} viewId={dbRef.viewId} widthOf={widthOf} totalWidth={totalWidth} onResize={startResize} />;

  const pendingRow = (entry: PendingEntry) => <PendingRow key={entry.key} entry={entry} submit={newRow.submit} type={newRow.type} widths={widths} totalWidth={totalWidth} />;

  const renderBody = (list: QueryRow[], extra: RowProps, key = "") => {
    // The groups' extra values differ, so they name the group's "New page" slot.
    const slot = JSON.stringify(extra);
    return (
      <>
        {list.map((row, index) => (
          <Fragment key={row.id}>
            <TableRow drag={rowDrag} mark={markFor(row.id, key, { index, length: list.length })} dbRef={dbRef} rowId={row.id} layout={layout} onOpen={open} onAddBelow={addBelow} selected={selection.ids.has(row.id)} onSelect={selection.toggle} onEditDone={row.id === newRow.editingId ? newRow.done : undefined} />
            {newRow.pending.filter((e) => e.afterRowId === row.id).map(pendingRow)}
          </Fragment>
        ))}
        {newRow.pending.filter((e) => e.slot === slot && e.afterRowId === undefined).map(pendingRow)}
        <button
          type="button"
          className="t-new"
          style={{ width: totalWidth }}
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
    <div ref={scroller} className="table-scroll">
      <div ref={root} className="page-pad-left" onDragOver={drag.onDragOver} onDrop={drag.onDrop}>
        {group === undefined ? (
          <div className="table" data-list-group="" onKeyDown={onCellKeys}>
            {header}
            {rows.length === 0 && <FilteredEmpty dbRef={dbRef} config={config} />}
            {renderBody(rows, {})}
          </div>
        ) : (
          <div className="table grouped" onKeyDown={onCellKeys}>
            {rows.length === 0 && <FilteredEmpty dbRef={dbRef} config={config} />}
            {groups.map((g) => (
              <TableGroup key={g.key} group={g} prop={schema.get(group.propertyId)} header={header} renderBody={renderBody} />
            ))}
            {groups.length === 0 && !hasFilters(config) && <div className="empty-view">No pages match this view</div>}
          </div>
        )}
        <TableFooter viewId={dbRef.viewId} config={config} schema={schema} rows={rows} cols={cols} widths={widths} />
        {selection.ids.size > 0 && (
          <SelectionBar collectionId={dbRef.collectionId} cols={cols} selected={[...selection.ids]} total={selection.total} onSelectAll={selection.all} onClear={selection.clear} />
        )}
        {dialog}
      </div>
    </div>
  );
}
