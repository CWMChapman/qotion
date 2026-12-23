import type { ReactElement } from "react";
import { IconCompose } from "../../common/ui/index.ts";

/** The "New page" action in the sidebar header; the App decides where a new page lands. */
export function NewPageButton({ onNewPage }: { onNewPage: () => void }): ReactElement {
  return (
    <button type="button" className="icon-btn" title="New page" aria-label="New page" onClick={onNewPage}>
      <IconCompose size={16} />
    </button>
  );
}
