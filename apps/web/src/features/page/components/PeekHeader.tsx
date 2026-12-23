import { useState, type ReactElement, type ReactNode } from "react";
import { PageId, type PageCover as Cover, type RowId } from "@tn/core/contracts";
import { pickRandomCover, toastStore } from "../../../common/ui/index.ts";
import { requestPageComment } from "../../comments/index.ts";
import { databaseActions, useDatabase } from "../../database/index.ts";
import { actionFailureText } from "../actions.ts";
import { PageCover } from "./PageCover.tsx";
import { PageHeaderControls } from "./PageHeader.tsx";
import { PageIconPicker } from "./PageIconPicker.tsx";

const report = (error: unknown): void => {
  toastStore.show({ message: actionFailureText("Couldn't update the page", error) });
};

/**
 * Cover, icon and hover chrome of a peeked row, above its title (`children`). Read and written through the database
 * store (the page store holds the page behind the peek). The peek shows only rows it also lets you edit.
 */
export function PeekHeader({ rowId, children }: { rowId: RowId; children: ReactNode }): ReactElement {
  const cover = useDatabase((s) => s.rows[rowId]?.cover ?? null);
  const icon = useDatabase((s) => s.rows[rowId]?.icon ?? null);
  // Anchored on an element that outlives the pick: "Add icon" goes away once there is an icon.
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const toggle = (next: HTMLElement | null): void => setAnchor((open) => (open === null ? next : null));
  const pageId = PageId.parse(rowId);
  const setCover = (next: Cover | null): void => void databaseActions.setRowCover(rowId, next).catch(report);
  const setIcon = (next: string | null): void => void databaseActions.setRowIcon(rowId, next).catch(report);

  return (
    <div className="peek-head">
      {cover !== null && <PageCover pageId={pageId} cover={cover} canEdit onChange={setCover} />}
      {icon !== null && (
        <button type="button" className="peek-icon" aria-label="Change page icon" onClick={(event) => toggle(event.currentTarget)}>
          {icon}
        </button>
      )}
      <PageHeaderControls
        icon={icon}
        canEditIcon
        isOpen={anchor !== null}
        onOpenIcon={(event) => toggle(event.currentTarget.parentElement)}
        onAddCover={cover === null ? () => setCover(pickRandomCover()) : undefined}
        onAddComment={() => requestPageComment(pageId)}
      />
      {anchor !== null && <PageIconPicker anchor={anchor} currentIcon={icon} onSelect={setIcon} onClose={() => setAnchor(null)} />}
      {children}
    </div>
  );
}
