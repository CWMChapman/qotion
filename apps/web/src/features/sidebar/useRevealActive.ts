import { useEffect } from "react";
import { PageId } from "@tn/core/contracts";
import { useLocation } from "../../common/routing/index.ts";
import { sidebarActions, sidebarStore } from "./store.ts";
import { ancestorIds } from "./tree.ts";
import { useSidebar } from "./useStore.ts";

/** Opens the ancestors of the open page (and the database itself on a `?v=` URL) so its row shows. */
export function useRevealActive(): void {
  const { pathname, search } = useLocation();
  const raw = /\/p\/([^/]+)$/.exec(pathname)?.[1];
  const onView = new URLSearchParams(search).has("v");
  const found = useSidebar((state) => {
    const parsed = PageId.safeParse(raw);
    return parsed.success && state.pages?.[parsed.data] !== undefined;
  });

  // Once per page open: a later move of the open page must not reopen rows by itself.
  useEffect(() => {
    if (!found) return;
    const pageId = PageId.parse(raw);
    const ids = ancestorIds(sidebarStore.getState().pages, pageId);
    sidebarActions.reveal(onView ? [...ids, pageId] : ids);
  }, [found, raw, onView]);
}
