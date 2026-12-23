// A title save that met a newer version: resend over another field's change, yield to someone else's rename.
import type { PageDetail, PageResponse } from "@tn/core/contracts";
import { isQueuedOffline, type QueuedOffline } from "../../common/api/index.ts";
import type { PageContext } from "./api.ts";
import { dropQueuedTitles, forgetHeldTitle, isOffline, showRenameConflict, showSaveFailed } from "./titleOffline.ts";
import { applyDraft, clearTimer, errorMessage, setState, withRecent, type Internals, type PendingSave } from "./titleState.ts";

export interface Sent {
  save: PendingSave;
  ctx: PageContext;
}

/** One save on its way to the server, with the title the user's edit started from. */
export interface Attempt extends Sent {
  base: string;
}

/** The save paths a conflict hands back to. */
export interface SavePaths {
  adopt(internals: Internals, sent: Sent, res: PageResponse | QueuedOffline): void;
  keepForReconnect(internals: Internals, attempt: Attempt): Promise<void>;
  commit(internals: Internals, save: PendingSave, from: { ctx: PageContext; base: string }): Promise<void>;
}

/** Someone else renamed first: show their title, and send the user's only if they ask for it. */
async function yieldToRename(
  internals: Internals,
  { save, ctx }: Attempt,
  { fresh, paths }: { fresh: PageDetail; paths: SavePaths },
): Promise<void> {
  const { pageId } = save;
  const current = internals.state.pageId === pageId;
  const mine = (current ? internals.state.draftTitle : null) ?? save.title;
  const theirs = fresh.page.title;
  forgetHeldTitle(pageId);
  if (current) {
    clearTimer(internals);
    internals.pendingSave = null;
    internals.savedTitle = theirs;
    const { detail, recent } = internals.state;
    setState(internals, {
      saving: false,
      error: null,
      draftTitle: theirs,
      detail: detail === null ? null : { ...detail, page: fresh.page },
      recent: withRecent(recent, { id: pageId, title: theirs }),
    });
  }
  // The toast may be clicked after the user has moved on: it keeps this page's context.
  showRenameConflict({ theirs, mine }, () => {
    if (internals.state.pageId === pageId) applyDraft(internals, mine);
    const again = { pageId, title: mine, ifMatch: fresh.page.version };
    void paths.commit(internals, again, { ctx, base: theirs });
  });
  await dropQueuedTitles(ctx.userId, pageId, new Date().toISOString());
}

/**
 * The version moved under the save. If the title did not, take the new version and send the user's title
 * once more; a rename by someone else is never overwritten.
 */
export async function rebaseAndRetry(internals: Internals, attempt: Attempt, paths: SavePaths): Promise<void> {
  const { save, ctx } = attempt;
  let held = save;
  try {
    const fresh = await internals.api.get(ctx, save.pageId);
    const current = internals.state.pageId === save.pageId;
    const draft = current ? internals.state.draftTitle : null;
    const sent = { ...save, title: draft ?? save.title, ifMatch: fresh.page.version };
    // An earlier save of ours may have moved `savedTitle` since this one was made.
    const known = current ? internals.savedTitle : attempt.base;
    if (fresh.page.title !== known && fresh.page.title !== sent.title) {
      await yieldToRename(internals, attempt, { fresh, paths });
      return;
    }
    held = sent;
    const sentAt = new Date().toISOString();
    const res = await internals.api.patchTitle({ ...sent, ctx, clientMutationId: internals.newId() });
    paths.adopt(internals, { save: sent, ctx }, res);
    if (!isQueuedOffline(res)) await dropQueuedTitles(ctx.userId, save.pageId, sentAt);
  } catch (err) {
    if (isOffline(err)) {
      await paths.keepForReconnect(internals, { ...attempt, save: held });
      return;
    }
    if (internals.state.pageId === save.pageId) setState(internals, { saving: false, error: errorMessage(err) });
    showSaveFailed(() => void rebaseAndRetry(internals, attempt, paths));
  }
}
