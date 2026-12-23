// The last PageDetails seen by this tab, so a revisit paints at once while the page revalidates.
import type { PageDetail, PageId } from "@tn/core/contracts";
import type { PageContext } from "./api.ts";
import type { PageState } from "./storeTypes.ts";

export const DETAIL_CACHE_CAP = 20;

export interface DetailCache {
  get(ctx: PageContext, pageId: PageId): PageDetail | undefined;
  /** Keeps the cache in step with a store change: remembers the open detail, forgets a missing page. */
  record(ctx: PageContext | null, state: PageState): void;
}

/** LRU for one `userId + workspaceId` at a time; another context empties it. */
export function createDetailCache(): DetailCache {
  const entries = new Map<PageId, PageDetail>();
  let owner = "";
  const use = (ctx: PageContext): void => {
    const next = `${ctx.userId}:${ctx.workspaceId}`;
    if (next !== owner) entries.clear();
    owner = next;
  };
  const put = (detail: PageDetail): void => {
    entries.delete(detail.page.id);
    entries.set(detail.page.id, detail);
    const oldest = entries.keys().next().value;
    if (entries.size > DETAIL_CACHE_CAP && oldest !== undefined) entries.delete(oldest);
  };
  return {
    get(ctx, pageId) {
      use(ctx);
      const hit = entries.get(pageId);
      if (hit !== undefined) put(hit);
      return hit;
    },
    record(ctx, state) {
      if (ctx === null) return;
      use(ctx);
      if (state.missing && state.pageId !== null) entries.delete(state.pageId);
      else if (state.detail !== null) put(state.detail);
    },
  };
}
