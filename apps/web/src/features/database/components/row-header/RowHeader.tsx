import { useState, useSyncExternalStore } from "react";
import type { PropertyDef, RowId } from "@tn/core/contracts";
import { isServerReachable, subscribeReachable } from "../../../../common/offline/connectivity.ts";
import { useIsMobile } from "../../../../common/layout/useIsMobile.ts";
import type { DbRef } from "../../selectors.ts";
import { AddPropertyButton } from "../property-editor/AddPropertyButton.tsx";
import { RowProp } from "./RowProp.tsx";
import { databaseSelectors } from "../../store.ts";
import { useDatabase } from "../../useStore.ts";
import "./RowHeader.css";

export interface RowHeaderProps {
  rowId: RowId;
}

/**
 * Property list above a row page. The row's collection must already be loaded (the page route loads it from the
 * page's `collection_id`); until then, or for an unknown row, it renders nothing. The title is the page title, so it is skipped.
 */
export function RowHeader({ rowId }: RowHeaderProps) {
  const collectionId = useDatabase((s) => databaseSelectors.rowCollection(s, rowId));
  const defs = useDatabase((s) => (collectionId === undefined ? undefined : databaseSelectors.properties(s, collectionId)));
  const trashed = useDatabase((s) => databaseSelectors.isRowTrashed(s, rowId));
  const viewId = useDatabase((s) => (collectionId === undefined ? undefined : databaseSelectors.bundle(s, collectionId)?.views[0]?.config.id));
  if (collectionId === undefined || defs === undefined || viewId === undefined) return null;
  const dbRef = { collectionId, viewId };
  return (
    <div className="row-props">
      <RowProps key={rowId} dbRef={dbRef} rowId={rowId} defs={defs.filter((d) => d.type !== "title")} readOnly={trashed} />
    </div>
  );
}

/** Properties a phone shows before "N more properties". */
const MOBILE_SHOWN = 6;

interface PropListProps {
  dbRef: DbRef;
  rowId: RowId;
  defs: readonly PropertyDef[];
  readOnly: boolean;
}

function RowProps({ dbRef, rowId, defs, readOnly }: PropListProps) {
  const mobile = useIsMobile();
  const [expanded, setExpanded] = useState(false);
  const folded = mobile && !expanded && defs.length > MOBILE_SHOWN;
  const hidden = defs.length - MOBILE_SHOWN;
  // Order is the database's own, written to the server: not for a trashed page, and not without a connection.
  const reachable = useSyncExternalStore(subscribeReachable, isServerReachable);
  const reorderable = !readOnly && reachable;
  return (
    <>
      <dl className="row-header">
        {(folded ? defs.slice(0, MOBILE_SHOWN) : defs).map((d) => (
          <RowProp key={d.id} dbRef={dbRef} rowId={rowId} def={d} order={reorderable ? { index: defs.indexOf(d), ids: defs.map((x) => x.id) } : null} readOnly={readOnly} />
        ))}
      </dl>
      {folded && (
        <button type="button" className="row-props__more" onClick={() => setExpanded(true)}>
          {hidden === 1 ? "1 more property" : `${hidden} more properties`}
        </button>
      )}
      {/* A property added here has to be seen; one added elsewhere stays folded. */}
      {!readOnly && <AddPropertyButton dbRef={dbRef} label="+ Add a property" onAdd={() => setExpanded(true)} />}
    </>
  );
}
