import type { View } from "@tn/core/contracts";
import { copyLinkWithToast } from "../../../../common/clipboard/copyText.ts";
import { activeWorkspace, pagePath } from "../../../../common/routing/index.ts";

/** Copies a link that opens this view: the page that hosts it (or the database's own page) with `?v=`. */
export function copyViewLink(view: View): void {
  const ws = activeWorkspace();
  if (ws === null) return;
  const url = `${window.location.origin}${pagePath(ws, view.hostPageId ?? view.collectionId, { v: view.config.id })}`;
  void copyLinkWithToast(url);
}
