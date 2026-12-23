// Sidebar tree store (SKILL §9): plain TS state + actions + selectors. One load per context,
// optimistic writes around the gateway, /ws page events applied by version, a debounced reload
// for events that name pages this store cannot render yet.
import { randomUuid } from "../../common/id/randomUuid.ts";
import { getSocket, type Socket } from "../../common/realtime/index.ts";
import { sidebarApi, type SidebarApi } from "./api.ts";
import { buildSidebarActions } from "./storeActions.ts";
import {
  favoriteEnv,
  initialState,
  mutationEnv,
  runCreateTeam,
  runLoad,
  runLoadCollectionViews,
  setContext,
  setState,
  type Internals,
} from "./storeRuntime.ts";
import { parentKey } from "./tree.ts";
import type { PageId } from "@tn/core/contracts";
import type { SidebarContext, SidebarStore } from "./types.ts";

export type { ParentRef, SidebarContext, SidebarState, SidebarStore } from "./types.ts";
export type { TreePage } from "./tree.ts";

export const RELOAD_DEBOUNCE_MS = 50;

export interface SidebarStoreOptions {
  api?: SidebarApi;
  socket?: (ctx: SidebarContext) => Socket | null;
  newId?: () => string;
  debounceMs?: number;
}

const EMPTY_IDS: readonly PageId[] = [];

function defaultSocket(ctx: SidebarContext): Socket | null {
  if (typeof window === "undefined") return null;
  return getSocket(ctx.account, ctx.userId, ctx.workspaceId);
}

export function createSidebarStore(opts: SidebarStoreOptions = {}): SidebarStore {
  const internals: Internals = {
    api: opts.api ?? sidebarApi,
    socketFactory: opts.socket ?? defaultSocket,
    newId: opts.newId ?? (() => randomUuid()),
    debounceMs: opts.debounceMs ?? RELOAD_DEBOUNCE_MS,
    listeners: new Set(),
    state: initialState(),
    ctx: null,
    socket: null,
    unsubscribes: [],
    pending: new Map(),
    reloadTimer: undefined,
    requestSeq: 0,
    memoryOwner: null,
  };
  const actions = buildSidebarActions({
    env: mutationEnv(internals),
    favEnv: favoriteEnv(internals),
    state: () => internals.state,
    newId: internals.newId,
    patch: (patch) => setState(internals, patch),
    setContext: (ctx) => setContext(internals, ctx),
    load: () => runLoad(internals),
    loadCollectionViews: (pageId) => runLoadCollectionViews(internals, pageId),
    createTeam: (input) => runCreateTeam(internals, input),
    reset: () => {
      internals.pending.clear();
      void runLoad(internals);
    },
  });
  return {
    getState: () => internals.state,
    subscribe(listener) {
      internals.listeners.add(listener);
      return () => internals.listeners.delete(listener);
    },
    actions,
    selectors: {
      childrenOf: (state, parent) => {
        const key = parentKey(parent);
        return key === null ? EMPTY_IDS : (state.children[key] ?? EMPTY_IDS);
      },
      page: (state, id) => state.pages[id],
      isFavorite: (state, id) => (state.favorites ?? []).some((item) => item.pageId === id),
    },
  };
}

export const sidebarStore = createSidebarStore();
export const sidebarActions = sidebarStore.actions;
export const sidebarSelectors = sidebarStore.selectors;
