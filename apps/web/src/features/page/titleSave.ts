// Debounced title save for the page store.
import type { PageId, PageResponse } from "@tn/core/contracts";
import { ApiError, isQueuedOffline, type QueuedOffline } from "../../common/api/index.ts";
import type { PageContext, PageTitleRequest } from "./api.ts";
import { overlayPending } from "./pageSettings.ts";
import { rebaseAndRetry, type Attempt, type SavePaths, type Sent } from "./titleConflict.ts";
import { dropQueuedTitles, forgetHeldTitle, isOffline, noteQueuedTitle, showSaveFailed } from "./titleOffline.ts";
import { applyDraft, clearTimer, errorMessage, setState, withRecent, type Internals, type PendingSave } from "./titleState.ts";

export * from "./titleState.ts";
export { runSetIcon } from "./iconSave.ts";

type SendTitle = (req: PageTitleRequest) => Promise<PageResponse | QueuedOffline>;

function isStale(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 409 || err.status === 412);
}

/** The rename waits in the outbox: it counts as saved here, so typing the old title back is sent too. */
function adoptQueued(internals: Internals, save: PendingSave, ctx: PageContext): void {
  const { pageId, title } = save;
  noteQueuedTitle(ctx.userId, pageId, title);
  if (internals.state.pageId !== pageId) return;
  internals.savedTitle = title;
  const { draftTitle, recent } = internals.state;
  setState(internals, { saving: false, error: null, recent: withRecent(recent, { id: pageId, title }) });
  if (draftTitle !== null && draftTitle !== title) scheduleSave(internals);
}

function adoptResult(internals: Internals, { save, ctx }: Sent, res: PageResponse | QueuedOffline): void {
  if (isQueuedOffline(res)) {
    adoptQueued(internals, save, ctx);
    return;
  }
  forgetHeldTitle(save.pageId);
  adoptSaved(internals, save.pageId, res);
}

function adoptSaved(internals: Internals, pageId: PageId, res: PageResponse): void {
  if (internals.state.pageId !== pageId) return;
  internals.savedTitle = res.page.title;
  const { detail, draftTitle, recent } = internals.state;
  // Keystrokes made while the request ran stay on screen and are saved next.
  const title = draftTitle ?? res.page.title;
  setState(internals, {
    saving: false,
    detail: detail === null ? null : { ...detail, page: overlayPending(internals, { ...res.page, title }) },
    recent: withRecent(recent, { id: pageId, title: res.page.title }),
  });
  if (title !== res.page.title) scheduleSave(internals);
}

/** The server was not reached: the title stays on screen and goes to the outbox through the gateway. */
async function keepForReconnect(internals: Internals, attempt: Attempt): Promise<void> {
  const { save, ctx } = attempt;
  const current = internals.state.pageId === save.pageId;
  const title = (current ? internals.state.draftTitle : null) ?? save.title;
  const next = { ...attempt, save: { ...save, title } };
  if (current) setState(internals, { saving: false, error: null });
  try {
    const { pageId, ifMatch } = save;
    const res = await internals.api.patchTitle({ ctx, pageId, title, ifMatch, clientMutationId: internals.newId() });
    adoptResult(internals, next, res);
  } catch (err) {
    // The server is back after all, and the page has moved on.
    if (isStale(err)) {
      await rebaseAndRetry(internals, next, savePaths);
      return;
    }
    if (current) setState(internals, { error: errorMessage(err) });
    showSaveFailed(() => void keepForReconnect(internals, next));
  }
}

function revertTitle(internals: Internals, save: PendingSave, err: unknown): void {
  const { pageId } = save;
  showSaveFailed(() => {
    if (internals.state.pageId !== pageId) return;
    applyDraft(internals, save.title);
    scheduleSave(internals);
  });
  if (internals.state.pageId !== pageId) return;
  const detail = internals.state.detail;
  const fallback = internals.savedTitle;
  setState(internals, {
    saving: false,
    draftTitle: fallback,
    detail: detail === null ? null : { ...detail, page: { ...detail.page, title: fallback } },
    error: errorMessage(err),
  });
}

interface CommitOptions {
  send?: SendTitle;
  /** The context of the save's own page, when the store may have left it. */
  ctx?: PageContext;
  /** The title the edit started from, likewise. */
  base?: string;
}

/** What the edit started from: the open page's saved title, unless the store has left that page. */
function startedFrom(internals: Internals, current: boolean, base: string | undefined): string {
  return current ? internals.savedTitle : (base ?? internals.savedTitle);
}

export async function commitTitle(internals: Internals, save: PendingSave, opts: CommitOptions = {}): Promise<void> {
  const ctx = opts.ctx ?? internals.ctx;
  if (ctx === null) return;
  const send = opts.send ?? internals.api.patchTitle;
  const current = internals.state.pageId === save.pageId;
  const sent = { ...save, clientMutationId: internals.newId() };
  const attempt: Attempt = { save, ctx, base: startedFrom(internals, current, opts.base) };
  // Another page's save must not mark the open one as saving, nor be resent when it is hidden.
  if (current) {
    internals.inFlight = sent;
    setState(internals, { saving: true, error: null });
  }
  const sentAt = new Date().toISOString();
  try {
    const res = await send({ ctx, ...sent });
    adoptResult(internals, { save, ctx }, res);
    if (!isQueuedOffline(res)) await dropQueuedTitles(ctx.userId, save.pageId, sentAt);
  } catch (err) {
    if (isStale(err)) await rebaseAndRetry(internals, attempt, savePaths);
    else if (isOffline(err)) await keepForReconnect(internals, attempt);
    else revertTitle(internals, save, err);
  } finally {
    if (internals.inFlight === sent) internals.inFlight = null;
  }
}

const savePaths: SavePaths = { adopt: adoptResult, keepForReconnect, commit: commitTitle };

export function scheduleSave(internals: Internals): void {
  clearTimer(internals);
  const { pageId, detail, draftTitle } = internals.state;
  if (pageId === null || detail === null || draftTitle === null || draftTitle === internals.savedTitle) {
    internals.pendingSave = null;
    return;
  }
  internals.pendingSave = { pageId, title: draftTitle, ifMatch: detail.page.version };
  internals.timer = setTimeout(() => void flushSave(internals), internals.debounceMs);
}

/** Saves a title edit still inside its debounce window now. */
export function flushSave(internals: Internals, send?: SendTitle): Promise<void> {
  clearTimer(internals);
  const save = internals.pendingSave;
  internals.pendingSave = null;
  return save === null ? Promise.resolve() : commitTitle(internals, save, { send });
}

/**
 * The page is being hidden or unloaded: send the title with a request that outlives the document.
 * A hidden tab keeps the version check, so a concurrent rename still takes the 409 rebase path.
 */
export function flushOnHide(internals: Internals, { unloading }: { unloading: boolean }): void {
  const keepalive = internals.api.patchTitleKeepalive;
  if (keepalive === undefined) return;
  // Offline a direct request is lost; the normal save puts the title in the outbox.
  if (navigator.onLine === false) {
    void flushSave(internals);
    return;
  }
  // On unload nothing is left to retry a refusal, and the typed title must win.
  const send: SendTitle = (req) => keepalive(unloading ? { ...req, ifMatch: undefined } : req);
  if (internals.pendingSave !== null) {
    void flushSave(internals, send);
    return;
  }
  const { inFlight, ctx } = internals;
  if (inFlight?.clientMutationId === undefined || ctx === null) return;
  void send({ ctx, ...inFlight, clientMutationId: inFlight.clientMutationId }).catch(() => {
    // The original request is still running; it reports its own failure.
  });
}
