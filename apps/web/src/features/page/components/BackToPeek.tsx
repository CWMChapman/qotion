import type { ReactElement } from "react";
import { createPortal } from "react-dom";
import type { PageDetail } from "@tn/core/contracts";
import { useTopBarStartSlot } from "../../../common/layout/topBarStartSlot.ts";
import { useIsMobile } from "../../../common/layout/useIsMobile.ts";
import { backToPeek, pagePath, peekReturnMode } from "../../../common/routing/index.ts";
import { IconCollapseDiagonal } from "../../../common/ui/index.ts";
import { useAccount } from "../../account/index.ts";
import { rowCollectionOf } from "../rowCollection.ts";

/** On a row's full page: the control at the start of the top bar that shrinks it back into a peek. */
export function BackToPeek({ page }: { page: PageDetail["page"] }): ReactElement | null {
  const account = useAccount();
  const mobile = useIsMobile();
  const slot = useTopBarStartSlot();
  // A phone's full page already is the sheet's form, with its own Back.
  const collectionId = rowCollectionOf(page);
  if (mobile || collectionId === null || page.trashedAt != null) return null;
  // Names the peek this really returns to; unknown for a full page that was not opened from a row.
  const mode = peekReturnMode(page.id);
  const tip = mode === null ? "Back to peek" : `Back to ${mode} peek`;
  const open = (): void => {
    const ws = { n: String(account.accountIndex), slug: account.workspace.slug };
    backToPeek(page.id, pagePath(ws, collectionId, { peek: page.id }));
  };
  if (slot === null) return null;
  return createPortal(
    <button type="button" className="icon-btn peek-tip back-to-peek" aria-label="Back to peek" data-tip={tip} onClick={open}>
      <IconCollapseDiagonal size={18} />
    </button>,
    slot,
  );
}
