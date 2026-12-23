import type { PageId, TeamId } from "@tn/core/contracts";
import { ApiError } from "../../common/api/index.ts";
import { showProgressToast, toastStore } from "../../common/ui/index.ts";
import { offerUndo, trashMessage } from "../../common/undo/index.ts";
import { runAddFavorite, runRemoveFavorite, runReorderFavorite, type FavoriteEnv } from "./favorites.ts";
import {
  createPage,
  duplicateSidebarPage,
  renamePage,
  restoreSidebarPage,
  trashPage,
  type SidebarMutationEnv,
} from "./mutations.ts";
import { writeExpanded } from "./cache.ts";
import { reportError } from "./errors.ts";
import { moveWithUndo, undoMove } from "./moveActions.ts";
import type { LastMove, SidebarContext, SidebarState } from "./types.ts";

export interface StoreActionDeps {
  env: SidebarMutationEnv;
  favEnv: FavoriteEnv;
  state: () => SidebarState;
  newId: () => string;
  patch: (patch: Partial<SidebarState>) => void;
  setContext: (ctx: SidebarContext | null) => Promise<void>;
  load: () => Promise<void>;
  loadCollectionViews: (pageId: PageId) => Promise<void>;
  createTeam: (input: import("@tn/core/contracts").CreateTeamRequest) => Promise<import("@tn/core/contracts").TeamRef | null>;
  reset: () => void;
}

async function trashWithToast(deps: StoreActionDeps, pageId: PageId): Promise<void> {
  const title = deps.state().pages[pageId]?.title ?? "";
  const pending = trashPage(deps.env, pageId);
  // Pushed before the server answers: the row is already gone, so Cmd+Z must mean this trash.
  offerUndo({
    pageId,
    message: trashMessage(title),
    settled: pending.then((ids) => ids !== null),
    run: async () => {
      if ((await pending) !== null) await restoreAndReload(deps, pageId);
    },
  });
  const trashedIds = await pending;
  if (trashedIds === null) return;
  const removed = new Set<PageId>(trashedIds);
  deps.patch({
    favorites: deps.state().favorites.filter((item) => !removed.has(item.pageId)),
    lastTrashed: pageId,
    lastMove: null,
  });
}

async function restoreAndReload(deps: StoreActionDeps, pageId: PageId): Promise<void> {
  let failure: unknown = null;
  const onError = (error: unknown): void => {
    failure = error;
  };
  const ok = await restoreSidebarPage({ ...deps.env, onError }, pageId);
  if (!ok) {
    // Already restored elsewhere is what the user asked for.
    const code = failure instanceof ApiError ? failure.code : null;
    if (code === "NOT_FOUND") return showToast("That page was deleted permanently");
    if (code !== "NOT_TRASHED") return failure === null ? undefined : deps.env.onError(failure);
  }
  if (deps.state().lastTrashed === pageId) deps.patch({ lastTrashed: null });
  await deps.load();
}

async function duplicateAndReload(deps: StoreActionDeps, pageId: PageId): Promise<PageId | null> {
  const endProgress = showProgressToast("Duplicating…");
  const copiedId = await duplicateSidebarPage(deps.env, pageId);
  endProgress();
  if (copiedId !== null) void deps.load();
  return copiedId;
}

async function leaveTeam(deps: StoreActionDeps, teamId: TeamId): Promise<void> {
  const ctx = deps.env.ctx();
  if (ctx === null || deps.env.api.leaveTeam === undefined) return;
  try {
    await deps.env.api.leaveTeam({ ctx, teamId });
    await deps.load();
  } catch (err) {
    reportError(err);
  }
}

function showToast(message: string): void {
  toastStore.clear();
  toastStore.show({ message });
}

/** `runCreateTeam` leaves a failure in `state.error`, which is the load error row's: move it to a toast. */
async function createTeamWithToast(deps: StoreActionDeps, input: Parameters<StoreActionDeps["createTeam"]>[0]) {
  const team = await deps.createTeam(input);
  const { error } = deps.state();
  if (team === null && error !== null) {
    deps.patch({ error: null });
    showToast(error);
  }
  return team;
}

function setExpanded(deps: StoreActionDeps, pageId: PageId, open: boolean): void {
  const next: Record<string, true> = { ...deps.state().expanded };
  if (open) next[pageId] = true;
  else delete next[pageId];
  deps.patch({ expanded: next });
  const ctx = deps.env.ctx();
  if (ctx !== null) writeExpanded(ctx, pageId, open);
}

/** Opens rows for the current page without remembering them as the user's own choice. */
function reveal(deps: StoreActionDeps, pageIds: readonly PageId[]): void {
  const next: Record<string, true> = { ...deps.state().expanded };
  for (const id of pageIds) next[id] = true;
  deps.patch({ expanded: next });
}

export function buildSidebarActions(deps: StoreActionDeps) {
  return {
    setContext: deps.setContext,
    load: deps.load,
    loadCollectionViews: deps.loadCollectionViews,
    create: (input: import("@tn/core/contracts").CreatePageInput) => createPage(deps.env, input),
    createTeam: (input: Parameters<StoreActionDeps["createTeam"]>[0]) => createTeamWithToast(deps, input),
    rename: (pageId: PageId, title: string) => renamePage(deps.env, pageId, title),
    move: (pageId: PageId, target: import("./types.ts").MoveTarget) => moveWithUndo(deps, pageId, target),
    undoMove: (move: LastMove) => undoMove(deps, move),
    leaveTeam: (teamId: TeamId) => leaveTeam(deps, teamId),
    reveal: (pageIds: readonly PageId[]) => reveal(deps, pageIds),
    trash: (pageId: PageId) => trashWithToast(deps, pageId),
    restore: (pageId: PageId) => restoreAndReload(deps, pageId),
    duplicate: (pageId: PageId) => duplicateAndReload(deps, pageId),
    addFavorite: (pageId: PageId) => runAddFavorite(deps.favEnv, pageId),
    removeFavorite: (pageId: PageId) => runRemoveFavorite(deps.favEnv, pageId),
    reorderFavorite: (pageId: PageId, afterPageId: PageId | null) =>
      runReorderFavorite(deps.favEnv, pageId, afterPageId),
    setExpanded: (pageId: PageId, open: boolean) => setExpanded(deps, pageId, open),
    showToast,
    reset: deps.reset,
  };
}
