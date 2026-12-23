import type { ReactElement } from "react";
import type { PageId } from "@tn/core/contracts";
import { navigate, pagePath } from "../../common/routing/index.ts";
import type { activeWorkspace } from "../../common/routing/index.ts";
import { IconPage, IconTable } from "../../common/ui/index.ts";
import type { DropZone } from "./drag.ts";
import { sidebarActions } from "./store.ts";
import type { TreePage } from "./tree.ts";
import { addRow } from "./viewActions.ts";

export function rowClass(active: boolean, dropZone: DropZone | null): string {
  const base = active ? "sb-item sb-page sb-row active" : "sb-item sb-page sb-row";
  return dropZone === null ? base : `${base} sb-row--drop-${dropZone}`;
}

export function nodeIcon(page: TreePage, isDatabase: boolean): ReactElement | string {
  if (page.icon !== null) return page.icon;
  return isDatabase ? <IconTable size={16} /> : <IconPage size={16} />;
}

/** Creates a sub-page (or, for a database, a row opened in a peek) under `page`. */
export function addUnder({
  page,
  childIds,
  isDatabase,
  workspace,
}: {
  page: TreePage;
  childIds: readonly PageId[];
  isDatabase: boolean;
  workspace: ReturnType<typeof activeWorkspace>;
}): void {
  // Keystrokes typed while the create is in flight must not reach the previous page's title.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  if (isDatabase) {
    void addRow(page.id).then((rowId) => {
      if (rowId !== null && workspace !== null) navigate(pagePath(workspace, page.id, { peek: rowId }));
    });
    return;
  }
  sidebarActions.setExpanded(page.id, true);
  void sidebarActions
    .create({ teamId: page.teamId, parentPageId: page.id, afterId: childIds.at(-1) ?? null })
    .then((newId) => {
      if (newId !== null && workspace !== null) navigate(pagePath(workspace, newId));
    });
}
