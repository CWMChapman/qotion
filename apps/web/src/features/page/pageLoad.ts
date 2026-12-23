// Opening a page: paint from the detail cache when it can, then (re)validate against the server.
import type { PageDetail, PageId } from "@tn/core/contracts";
import { ApiError } from "../../common/api/index.ts";
import { recordRecentPage } from "../search/index.ts";
import type { PageContext } from "./api.ts";
import type { DetailCache } from "./detailCache.ts";
import { heldTitle } from "./titleOffline.ts";
import { errorMessage, flushSave, setState, withRecent, type Internals } from "./titleSave.ts";

export interface LoadRequest {
  pageId: PageId;
  ctx: PageContext;
  cache: DetailCache;
}

function adoptLoaded(internals: Internals, detail: PageDetail): void {
  const pageId = detail.page.id;
  const { detail: shown, draftTitle } = internals.state;
  // A save that finished after this read was sent is newer than the read.
  if (shown !== null && shown.page.version > detail.page.version) {
    setState(internals, { loading: false });
    return;
  }
  // A title typed on the cached copy stays; its save rebases on the new version.
  const writing = internals.pendingSave?.pageId === pageId || internals.inFlight?.pageId === pageId;
  const title = writing && draftTitle !== null ? draftTitle : (heldTitle(pageId) ?? detail.page.title);
  if (!writing) internals.savedTitle = detail.page.title;
  setState(internals, {
    detail: { ...detail, page: { ...detail.page, title } },
    draftTitle: title,
    loading: false,
    recent: withRecent(internals.state.recent, { id: pageId, title }),
  });
}

/** A title still waiting to be sent is what the user last typed: show it, so edits build on it. */
function withHeldTitle(detail: PageDetail): PageDetail {
  const title = heldTitle(detail.page.id);
  return title === undefined ? detail : { ...detail, page: { ...detail.page, title } };
}

export async function runLoad(internals: Internals, { pageId, ctx, cache }: LoadRequest): Promise<void> {
  void flushSave(internals);
  const seq = ++internals.requestSeq;
  internals.ctx = ctx;
  const cached = cache.get(ctx, pageId) ?? null;
  if (cached !== null) internals.savedTitle = cached.page.title;
  const shown = cached === null ? null : withHeldTitle(cached);
  setState(internals, {
    pageId,
    detail: shown,
    draftTitle: shown?.page.title ?? null,
    loading: true,
    saving: false,
    missing: false,
    error: null,
  });
  try {
    const detail = await internals.api.get(ctx, pageId);
    if (seq !== internals.requestSeq) return;
    recordRecentPage({ userId: ctx.userId, workspaceId: ctx.workspaceId, pageId, title: detail.page.title, icon: detail.page.icon, template: detail.page.isTemplate === true });
    adoptLoaded(internals, detail);
  } catch (err) {
    if (seq !== internals.requestSeq) return;
    const missing = err instanceof ApiError && err.status === 404;
    // A cached page stays on screen through any failure but "gone".
    setState(internals, {
      loading: false,
      missing,
      error: missing ? null : errorMessage(err),
      ...(missing ? { detail: null, draftTitle: null } : {}),
    });
  }
}
