// "Page" in the slash menu: a child of the open page, in the same teamspace, linked from it and opened right away.
import type { PageId } from "@tn/core/contracts";
import { activeWorkspace, navigate, pagePath } from "../../../../common/routing/index.ts";
import { sidebarActions, sidebarStore } from "../../../sidebar/index.ts";

/** `onCreated` runs before navigating, while the parent's editor is still mounted. */
export async function createSubPage(
  pageId: PageId,
  workspace?: { n: string; slug: string },
  onCreated?: (id: PageId) => void,
): Promise<void> {
  const teamId = sidebarStore.getState().pages[pageId]?.teamId;
  const ws = workspace ?? activeWorkspace();
  if (teamId === undefined || ws === null) return;
  const id = await sidebarActions.create({ teamId, parentPageId: pageId, afterId: null });
  if (id === null) return;
  onCreated?.(id);
  navigate(pagePath(ws, id));
}
