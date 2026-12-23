import { useState, type ReactElement } from "react";
import type { PageId } from "@tn/core/contracts";
import { IconTrash } from "../../../common/ui/index.ts";
import { DeleteForeverDialog, restoreWithToast } from "./trashActions.tsx";
import "./TrashedBanner.css";

export interface TrashedBannerProps {
  pageId: PageId;
  title: string;
}

/** Banner shown at the top of a trashed page with Restore page and Delete permanently (confirm). */
export function TrashedBanner({ pageId, title }: TrashedBannerProps): ReactElement {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleRestore = (): void => {
    setBusy(true);
    void restoreWithToast(pageId).then(() => setBusy(false));
  };

  // The dialog is a sibling: inside the banner it would inherit the banner's white text.
  return (
    <>
      <div className="trashed-banner" role="region" aria-label="Trashed page notice">
        <div className="trashed-banner__inner">
          <span className="trashed-banner__text">
            <IconTrash size={15} />
            This page is in Trash
          </span>
          <div className="trashed-banner__actions">
            <button type="button" className="trashed-banner__button" disabled={busy} onClick={handleRestore}>
              Restore page
            </button>
            <button type="button" className="trashed-banner__button" disabled={busy} onClick={() => setConfirmOpen(true)}>
              Delete permanently
            </button>
          </div>
        </div>
      </div>
      {confirmOpen && <DeleteForeverDialog pageId={pageId} title={title} onClose={() => setConfirmOpen(false)} />}
    </>
  );
}
