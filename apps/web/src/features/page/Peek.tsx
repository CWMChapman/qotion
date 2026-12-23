import { useLayoutEffect, useRef, type ReactElement } from "react";
import { PageId, type CollectionId, type RowId } from "@tn/core/contracts";
import { Skeleton } from "../../common/ui/Skeleton.tsx";
import { RowHeader, databaseActions, useDatabase } from "../database/index.ts";
import { PeekHeader } from "./components/PeekHeader.tsx";
import { FavoriteStar } from "./components/PageHeaderActions.tsx";
import { peekNeighbours, usePeekActions } from "./peekActions.ts";
import { PeekBar } from "./PeekBar.tsx";
import { PeekBody } from "./PeekBody.tsx";
import { PeekTitle } from "./PeekTitle.tsx";
import { usePeekDismiss } from "./usePeekDismiss.ts";
import { usePeekFocus, usePeekKeys } from "./usePeekKeys.ts";
import { usePeekRow, type PeekRowState } from "./usePeekRow.ts";
import { usePeekOpening } from "./usePeekOpening.ts";
import { usePeekClassName } from "./usePeekClassName.ts";
import { usePeekSheet } from "./usePeekSheet.ts";
import "./Peek.css";
import "./PeekMobile.css";

export interface PeekProps {
  rowId: RowId;
  /** The database the peek is open over. */
  collectionId: CollectionId;
  /** What the open-mode is remembered under: the view's id, or the database's. */
  viewKey: string;
  onClose: () => void;
  /** Opens a neighbouring row in the peek (the route rewrites `?peek`). */
  onStep: (rowId: RowId) => void;
}

const NOTICES: Record<Exclude<PeekRowState, "ready" | "loading">, string> = {
  missing: "This page doesn't exist or was deleted",
  trashed: "This page is in Trash",
  unavailable: "This page couldn't be loaded",
};

function PeekNotice({ state, onClose, onRestore }: { state: Exclude<PeekRowState, "ready" | "loading">; onClose: () => void; onRestore: () => void }): ReactElement {
  return (
    <div className="peek-notice" role="status">
      <p>{NOTICES[state]}</p>
      {state === "trashed" && (
        <button type="button" className="btn-ghost" onClick={onRestore}>
          Restore
        </button>
      )}
      <button type="button" className="btn-ghost" onClick={onClose}>
        Close
      </button>
    </div>
  );
}

/** Side panel for one database row: toolbar, editable title, properties, comments and the page body. */
export function Peek({ rowId, collectionId, viewKey, onClose, onStep }: PeekProps): ReactElement {
  const row = useDatabase((s) => s.rows[rowId]);
  const state = usePeekRow(rowId, collectionId);
  const inactive = state !== "ready";
  const baseClass = usePeekClassName(rowId);
  const rootRef = useRef<HTMLElement>(null);
  usePeekDismiss(onClose);
  const sheet = usePeekSheet(rootRef);
  const { shown, mode, fullPath, expand, chooseMode } = usePeekOpening({ rowId, viewKey, mobile: sheet.mobile });
  const className = shown === "center" ? `${baseClass} peek--center` : baseClass;
  usePeekKeys(inactive ? { onStep } : { ...peekNeighbours(rowId), onStep, onExpand: expand });
  usePeekFocus(rootRef, rowId);
  // A stepped-to row starts at its top.
  useLayoutEffect(() => {
    if (rootRef.current !== null) rootRef.current.scrollTop = 0;
  }, [rowId]);

  const actions = usePeekActions({ rowId, inactive, fullPath, expand, onStep, onClose });

  const star = state === "ready" ? <FavoriteStar pageId={PageId.parse(rowId)} /> : null;

  return (
    <>
      {shown === "center" && <div className="peek-backdrop" aria-hidden="true" onClick={onClose} />}
      <aside ref={rootRef} className={className} aria-label="Row peek" tabIndex={-1} {...sheet.props}>
        <PeekBar
          mobile={sheet.mobile}
          title={row?.title ?? ""}
          actions={actions}
          onClose={onClose}
          desktop={{ shown, mode, onMode: chooseMode, star }}
        />
        {state === "ready" ? (
          <div key={rowId}>
            <PeekHeader rowId={rowId}>
              <PeekTitle
                rowId={rowId}
                collectionId={collectionId}
                onEnter={() => rootRef.current?.querySelector<HTMLElement>(".bn-editor")?.focus()}
              />
            </PeekHeader>
            <RowHeader rowId={rowId} />
            <PeekBody rowId={rowId} />
          </div>
        ) : state === "loading" ? (
          <Skeleton className="peek-skeleton" label="Loading page" />
        ) : (
          <PeekNotice state={state} onClose={onClose} onRestore={() => void databaseActions.restoreRow(rowId, collectionId)} />
        )}
      </aside>
    </>
  );
}
