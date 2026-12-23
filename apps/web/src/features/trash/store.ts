import type { PageId } from "@tn/core/contracts";
import { trashApi, type TrashApi } from "./api.ts";
import { entryFromHit, entryFromItem, toErrorMessage, type TrashEntry } from "./entries.ts";
import { deleteEntryForever, restoreEntry, type TrashMutationEnv } from "./mutations.ts";
import type { TrashContext, TrashState } from "./types.ts";

export type { TrashEntry } from "./entries.ts";
export type { TrashContext, TrashState } from "./types.ts";

export const TRASH_SEARCH_DEBOUNCE_MS = 150;

export interface TrashStore {
  getState(): TrashState;
  subscribe(listener: () => void): () => void;
  actions: {
    setContext(ctx: TrashContext | null): void;
    load(ctx?: TrashContext): Promise<void>;
    /** Silent reload of the loaded pages after a trash change made elsewhere. */
    refresh(ctx?: TrashContext): Promise<void>;
    loadMore(ctx?: TrashContext): Promise<void>;
    setQuery(query: string, ctx?: TrashContext): void;
    restore(pageId: PageId, ctx?: TrashContext): Promise<void>;
    deleteForever(pageId: PageId, ctx?: TrashContext): Promise<void>;
    reset(): void;
  };
}

export interface TrashStoreOptions {
  api?: TrashApi;
  debounceMs?: number;
}

function initialState(): TrashState {
  return {
    entries: [],
    nextCursor: null,
    query: "",
    loading: false,
    searching: false,
    loadingMore: false,
    pending: [],
    error: null,
    notice: null,
    restoredId: null,
  };
}

interface TrashInternals {
  api: TrashApi;
  debounceMs: number;
  listeners: Set<() => void>;
  state: TrashState;
  ctx: TrashContext | null;
  timer: ReturnType<typeof setTimeout> | undefined;
  requestSeq: number;
  pagesLoaded: number;
  /** A quiet refresh is in flight / has to run once the current load is done. */
  refreshing: boolean;
  refreshQueued: boolean;
}

function setState(internals: TrashInternals, patch: Partial<TrashState>): void {
  internals.state = { ...internals.state, ...patch };
  for (const listener of internals.listeners) listener();
}

function clearTimer(internals: TrashInternals): void {
  if (internals.timer !== undefined) {
    clearTimeout(internals.timer);
    internals.timer = undefined;
  }
}

function mutationEnvFor(internals: TrashInternals): TrashMutationEnv {
  return {
    api: internals.api,
    state: () => internals.state,
    apply: (patch) => setState(internals, patch),
  };
}

async function fetchPage(
  internals: TrashInternals,
  ctx: TrashContext,
  cursor?: string,
): Promise<{ entries: TrashEntry[]; nextCursor: string | null }> {
  const query = internals.state.query.trim();
  if (query === "") {
    const res = await internals.api.listTrash({ workspaceId: ctx.workspaceId, account: ctx.account, cursor });
    return { entries: res.items.map(entryFromItem), nextCursor: res.nextCursor };
  }
  const res = await internals.api.searchTrash({
    workspaceId: ctx.workspaceId,
    account: ctx.account,
    query,
    cursor,
  });
  return { entries: res.hits.map(entryFromHit), nextCursor: res.nextCursor };
}

function startPatch(more: boolean, search: boolean): Partial<TrashState> {
  if (more) return { loadingMore: true, error: null };
  const cleared = { error: null, notice: null, restoredId: null };
  return search ? { ...cleared, searching: true } : { ...cleared, loading: true };
}

async function loadPage(
  internals: TrashInternals,
  ctx: TrashContext,
  { cursor, search = false }: { cursor?: string; search?: boolean } = {},
): Promise<void> {
  const seq = ++internals.requestSeq;
  const more = cursor !== undefined;
  // This load supersedes a refresh in flight, so run that one again afterwards.
  if (internals.refreshing) internals.refreshQueued = true;
  setState(internals, startPatch(more, search));
  try {
    const page = await fetchPage(internals, ctx, cursor);
    if (seq !== internals.requestSeq) return;
    const fetched = withoutPending(internals, page.entries);
    internals.pagesLoaded = more ? internals.pagesLoaded + 1 : 1;
    setState(internals, {
      entries: more ? [...internals.state.entries, ...fetched] : fetched,
      nextCursor: page.nextCursor,
      loading: false,
      searching: false,
      loadingMore: false,
    });
  } catch (err) {
    if (seq !== internals.requestSeq) return;
    setState(internals, { loading: false, searching: false, loadingMore: false, error: toErrorMessage(err) });
  }
  if (internals.refreshQueued) await refreshQuietly(internals, ctx);
}

/** A row with a restore/delete in flight stays optimistically removed. */
function withoutPending(internals: TrashInternals, entries: TrashEntry[]): TrashEntry[] {
  return entries.filter((entry) => !internals.state.pending.includes(entry.id));
}

const isBusy = (s: TrashState): boolean => s.loading || s.searching || s.loadingMore;

/** No spinner, the notice and error stay, and as many pages as were loaded stay loaded. */
async function refreshQuietly(internals: TrashInternals, explicitCtx?: TrashContext): Promise<void> {
  const ctx = explicitCtx ?? internals.ctx;
  // A debounced search is about to load anyway.
  if (ctx === null || internals.timer !== undefined) return;
  // Starting now would discard the load in flight.
  if (isBusy(internals.state)) {
    internals.refreshQueued = true;
    return;
  }
  internals.refreshQueued = false;
  internals.refreshing = true;
  const seq = ++internals.requestSeq;
  try {
    let page = await fetchPage(internals, ctx);
    const entries = [...page.entries];
    let pages = 1;
    while (pages < internals.pagesLoaded && page.nextCursor !== null && seq === internals.requestSeq) {
      page = await fetchPage(internals, ctx, page.nextCursor);
      entries.push(...page.entries);
      pages += 1;
    }
    if (seq !== internals.requestSeq) return;
    internals.pagesLoaded = pages;
    setState(internals, { entries: withoutPending(internals, entries), nextCursor: page.nextCursor });
  } catch {
    // Keep what is shown; the next change or visit loads again.
  } finally {
    if (seq === internals.requestSeq) internals.refreshing = false;
  }
}

function scheduleSearch(internals: TrashInternals, explicitCtx?: TrashContext): void {
  clearTimer(internals);
  const ctx = explicitCtx ?? internals.ctx;
  if (ctx === null) return;
  setState(internals, { searching: true, error: null });
  internals.timer = setTimeout(() => {
    internals.timer = undefined;
    void loadPage(internals, ctx, { search: true });
  }, internals.debounceMs);
}

function resetStore(internals: TrashInternals): void {
  clearTimer(internals);
  internals.requestSeq += 1;
  internals.pagesLoaded = 1;
  internals.refreshing = false;
  internals.refreshQueued = false;
  internals.ctx = null;
  setState(internals, initialState());
}

export function createTrashStore(opts: TrashStoreOptions = {}): TrashStore {
  const internals: TrashInternals = {
    api: opts.api ?? trashApi,
    debounceMs: opts.debounceMs ?? TRASH_SEARCH_DEBOUNCE_MS,
    listeners: new Set<() => void>(),
    state: initialState(),
    ctx: null,
    timer: undefined,
    requestSeq: 0,
    pagesLoaded: 1,
    refreshing: false,
    refreshQueued: false,
  };
  const mutationEnv = mutationEnvFor(internals);

  return {
    getState: () => internals.state,
    subscribe(listener) {
      internals.listeners.add(listener);
      return () => internals.listeners.delete(listener);
    },
    actions: {
      setContext: (ctx) => {
        internals.ctx = ctx;
      },
      load: async (ctx) => {
        const resolved = ctx ?? internals.ctx;
        if (resolved === null) return;
        clearTimer(internals);
        await loadPage(internals, resolved);
      },
      refresh: (ctx) => refreshQuietly(internals, ctx),
      loadMore: async (ctx) => {
        const resolved = ctx ?? internals.ctx;
        const { nextCursor } = internals.state;
        if (resolved === null || nextCursor === null || isBusy(internals.state)) return;
        await loadPage(internals, resolved, { cursor: nextCursor });
      },
      setQuery: (query, ctx) => {
        if (ctx !== undefined) internals.ctx = ctx;
        setState(internals, { query });
        scheduleSearch(internals, ctx);
      },
      restore: async (pageId, ctx) => {
        const resolved = ctx ?? internals.ctx;
        if (resolved === null) return;
        await restoreEntry(mutationEnv, pageId, resolved);
      },
      deleteForever: async (pageId, ctx) => {
        const resolved = ctx ?? internals.ctx;
        if (resolved === null) return;
        await deleteEntryForever(mutationEnv, pageId, resolved);
      },
      reset: () => resetStore(internals),
    },
  };
}

export const trashStore = createTrashStore();
