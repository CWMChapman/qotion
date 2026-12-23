import type { ReactElement } from "react";
import type { PageId } from "@tn/core/contracts";
import { useLastEdited } from "../useLastEdited.ts";

export function LastEditedFooter({ pageId }: { pageId: PageId }): ReactElement | null {
  const edit = useLastEdited(pageId);
  if (edit === null) return null;
  const at = new Date(edit.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  return (
    <div className="page-menu__footer">
      Last edited by {edit.by} · {at}
    </div>
  );
}
