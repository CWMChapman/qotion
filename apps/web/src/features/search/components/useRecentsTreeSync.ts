import type { UserId } from "@tn/core/contracts";
import { useEffect } from "react";
import { sidebarStore } from "../../sidebar/index.ts";
import { markRecentsInTree } from "../recents.ts";

/**
 * Remembers which recents the sidebar tree holds. The tree before a change counts too, so a page
 * is marked even when its removal is the first change after the visit.
 */
export function useRecentsTreeSync(userId: UserId | null): void {
  useEffect(() => {
    if (userId === null) return;
    let previous = sidebarStore.getState().pages;
    markRecentsInTree(userId, (id) => previous[id] !== undefined);
    return sidebarStore.subscribe(() => {
      const { pages } = sidebarStore.getState();
      if (pages === previous) return;
      const before = previous;
      previous = pages;
      markRecentsInTree(userId, (id) => before[id] !== undefined || pages[id] !== undefined);
    });
  }, [userId]);
}
