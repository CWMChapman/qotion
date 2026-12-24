// What the page menu's items do: copy the link, move and trash with their toasts and Undo.
import type { PageId } from "@tn/core/contracts";
import { copyLinkWithToast } from "../../../common/clipboard/copyText.ts";
import { downloadArchive } from "../../../common/download/archive.ts";
import { navigate, pagePath } from "../../../common/routing/index.ts";
import { toastStore } from "../../../common/ui/index.ts";
import { offerUndo, trashMessage, undoStack } from "../../../common/undo/index.ts";
import { actionFailureText, originOf, waitForDocsFlush, type MoveTarget } from "../actions.ts";
import type { PageContext } from "../api.ts";
import { appendTarget } from "../moveTargets.ts";
import { pageActions, pageStore } from "../store.ts";
import { rememberTrashToast } from "./trashActions.tsx";

export type Ws = { n: string; slug: string };

export async function copyPageLink(url: string): Promise<void> {
  await copyLinkWithToast(url);
}

/** Says so and returns true when there is no connection to do this with. */
function refusedOffline(): boolean {
  if (navigator.onLine) return false;
  toastStore.show({ message: actionFailureText("", null) });
  return true;
}

/** Downloads the page and everything under it as a ZIP, with what was typed just before included. */
export async function exportPage(ctx: PageContext, pageId: PageId, title: string): Promise<void> {
  if (refusedOffline()) return;
  await waitForDocsFlush();
  const path = `/api/v1/workspaces/${ctx.workspaceId}/pages/${pageId}/export`;
  await downloadArchive({ path, account: ctx.account, userId: ctx.userId, name: title });
}

/** Moves, or says why it could not. */
async function tryMove(pageId: PageId, target: MoveTarget): Promise<boolean> {
  if (await pageActions.move(pageId, target)) return true;
  const reason = pageStore.getState().error;
  const fallback = reason === null ? "Couldn't move the page" : `Couldn't move the page: ${reason}`;
  toastStore.show({ message: actionFailureText(fallback, reason) });
  return false;
}

export async function movePage(pageId: PageId, picked: MoveTarget): Promise<void> {
  if (refusedOffline()) return;
  const tree = await pageActions.listMoveTargets();
  const origin = originOf(tree, pageId);
  const { target, name } = tree === null ? { target: picked, name: null } : appendTarget(tree, picked, pageId);
  const message = name === null ? "Page moved" : `Moved to ${name}`;
  const pending = tryMove(pageId, target);
  if (origin === null) {
    if (await pending) toastStore.show({ message });
    return;
  }
  // Pushed before the server answers, so Cmd+Z during the request means this move.
  const run = async (): Promise<void> => {
    if (await pending) await tryMove(pageId, origin);
  };
  offerUndo({ pageId, message, keepOnRestore: true, settled: pending, run });
  await pending;
}

export async function trashPage(pageId: PageId, ws: Ws): Promise<void> {
  if (refusedOffline()) return;
  const message = trashMessage(pageStore.getState().draftTitle ?? "");
  const pending = pageActions.trash(pageId);
  // Pushed before the server answers, so Cmd+Z means this trash and not an older one.
  const entry = offerUndo({
    pageId,
    message,
    settled: pending,
    run: async () => {
      // A page already restored elsewhere is refused by the server; that failure stays quiet.
      if ((await pending) && (await pageActions.restore(pageId))) navigate(pagePath(ws, pageId));
    },
  });
  if (!(await pending)) {
    // Removed first, so the failure toast is the one left standing.
    undoStack.remove(entry);
    toastStore.show({ message: actionFailureText("Couldn't move the page to Trash", pageStore.getState().error) });
    return;
  }
  // No toast id when it was undone while the request was in flight.
  if (entry.toastId !== undefined) rememberTrashToast(pageId, entry.toastId);
}
