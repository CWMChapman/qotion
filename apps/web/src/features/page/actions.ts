import type { PageDetail, PageId, PageTree, RestorePageResponse, TeamId, UserId } from "@tn/core/contracts";
import { ApiError } from "../../common/api/index.ts";
import { getUserDb } from "../../common/offline/db.ts";
import { OFFLINE_MESSAGES, isOfflineError, OFFLINE_UNSUPPORTED } from "../../common/offline/errors.ts";
import { getPending, setDocPending, subscribePending } from "../../common/offline/pending.ts";
import { activeWorkspace, navigate, pagePath } from "../../common/routing/index.ts";
import { showProgressToast, toastStore } from "../../common/ui/index.ts";
import type { PageApi, PageContext } from "./api.ts";

export interface PageStateSlice {
  pageId: PageId | null;
  detail: PageDetail | null;
  error: string | null;
}

export interface PageActionEnv {
  api: PageApi;
  newId: () => string;
  getState: () => PageStateSlice;
  getCtx: () => PageContext | null;
  setState: (patch: Partial<PageStateSlice>) => void;
  /** Refetches the open page's detail without blanking it. */
  refreshCurrent: (pageId: PageId) => Promise<void>;
}

function toMessage(err: unknown): string {
  return err instanceof Error ? err.message : "Action failed";
}

const OFFLINE_TEXT = "You're offline — this needs a connection";

/**
 * What to say when a page action failed: the shared offline line, else `fallback`.
 * `err` is the thrown error, or the message the store kept of it.
 */
export function actionFailureText(fallback: string, err: unknown): string {
  const offline =
    (typeof navigator !== "undefined" && navigator.onLine === false) ||
    isOfflineError(err) ||
    err === OFFLINE_UNSUPPORTED ||
    err === OFFLINE_MESSAGES[OFFLINE_UNSUPPORTED] ||
    (err instanceof ApiError && err.code === "NETWORK");
  return offline ? OFFLINE_TEXT : fallback;
}

function currentRoute(): { pathname: string; search: string } {
  if (typeof window === "undefined") return { pathname: "", search: "" };
  return { pathname: window.location.pathname, search: window.location.search ?? "" };
}

export async function runRestore(
  env: PageActionEnv,
  req: { pageId: PageId; ctx: PageContext | null; onRestored?: (res: RestorePageResponse) => void },
): Promise<boolean> {
  const { pageId, ctx, onRestored } = req;
  const active = ctx ?? env.getCtx();
  if (active === null) return false;
  try {
    const res = await env.api.restore({ ctx: active, pageId, clientMutationId: env.newId() });
    if (env.getState().pageId === pageId) await env.refreshCurrent(pageId);
    onRestored?.(res);
    return true;
  } catch (err) {
    env.setState({ error: toMessage(err) });
    return false;
  }
}

export async function runDeleteForever(env: PageActionEnv, pageId: PageId, ctx: PageContext | null): Promise<boolean> {
  const active = ctx ?? env.getCtx();
  if (active === null) return false;
  try {
    await env.api.deleteForever({ ctx: active, pageId, clientMutationId: env.newId() });
    return true;
  } catch (err) {
    env.setState({ error: toMessage(err) });
    return false;
  }
}

/**
 * Copies a page, with a toast while it runs. Returns the copy for the caller to open, or null when there is
 * nothing to open: the copy failed, or the user has left the source page (the toast's Open goes there).
 */
export async function runDuplicate(env: PageActionEnv, pageId: PageId, ctx: PageContext | null): Promise<PageId | null> {
  const active = ctx ?? env.getCtx();
  if (active === null) return null;
  const from = currentRoute();
  const endProgress = showProgressToast("Duplicating…");
  try {
    const res = await env.api.duplicate({ ctx: active, pageId, includeChildren: true, clientMutationId: env.newId() });
    const copyId = res.page.id;
    const ws = activeWorkspace(from.pathname);
    endProgress();
    toastStore.show({
      message: "Duplicated",
      ...(ws === null ? {} : { action: { label: "Open", onAction: () => navigate(pagePath(ws, copyId)) } }),
    });
    const now = currentRoute();
    return now.pathname === from.pathname && now.search === from.search ? copyId : null;
  } catch (err) {
    endProgress();
    toastStore.show({ message: actionFailureText("Couldn't duplicate the page", err) });
    env.setState({ error: toMessage(err) });
    return null;
  }
}

export interface MoveTarget {
  teamId: TeamId;
  parentPageId: PageId | null;
  afterId: PageId | null;
}

export async function runMove(
  env: PageActionEnv,
  req: { pageId: PageId; target: MoveTarget; ctx: PageContext | null },
): Promise<boolean> {
  const active = req.ctx ?? env.getCtx();
  if (active === null) return false;
  try {
    await env.api.move({ ctx: active, pageId: req.pageId, ...req.target, clientMutationId: env.newId() });
    if (env.getState().pageId === req.pageId) await env.refreshCurrent(req.pageId);
    return true;
  } catch (err) {
    env.setState({ error: toMessage(err) });
    return false;
  }
}

export async function runListTree(env: PageActionEnv, ctx: PageContext | null): Promise<PageTree | null> {
  const active = ctx ?? env.getCtx();
  if (active === null) return null;
  try {
    return await env.api.listTree(active);
  } catch (err) {
    env.setState({ error: toMessage(err) });
    return null;
  }
}

/** Where a page sits now, as a move target that puts it back; null for rows and unknown pages. */
export function originOf(tree: PageTree | null, pageId: PageId): MoveTarget | null {
  const page = tree?.pages.find((p) => p.id === pageId);
  if (tree === null || page === undefined || page.parentType === "collection") return null;
  const before = tree.pages
    .filter((p) => p.teamId === page.teamId && p.parentPageId === page.parentPageId && p.id !== pageId && p.trashedAt === null)
    .filter((p) => p.position < page.position)
    .sort((a, b) => (a.position < b.position ? -1 : 1));
  return { teamId: page.teamId, parentPageId: page.parentPageId, afterId: before.at(-1)?.id ?? null };
}

export const FLUSH_WAIT_MS = 1_500;

/** Gives unsent editor updates a moment to reach the server (a trashed page no longer accepts them). */
export function waitForDocsFlush(timeoutMs: number = FLUSH_WAIT_MS): Promise<void> {
  if (getPending().docs === 0) return Promise.resolve();
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer);
      unsubscribe();
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    const unsubscribe = subscribePending(() => {
      if (getPending().docs === 0) done();
    });
  });
}

/** Drops a trashed page's "not synced yet" mark: the server refuses its updates, so it would never clear. */
export async function clearTrashedPending(userId: UserId, pageId: PageId): Promise<void> {
  setDocPending(userId, pageId, false);
  if (typeof indexedDB === "undefined") return;
  try {
    const db = await getUserDb(userId);
    const row = await db.get("docs", pageId);
    if (row?.pending === true) await db.put("docs", { ...row, pending: false }, pageId);
  } catch {
    // Signed out or wiped meanwhile: there is no mark left to drop.
  }
}
