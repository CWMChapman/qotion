import { SEARCH_Q_MAX, type SearchHit } from "@tn/core/contracts";
import { searchCache, type SearchCacheOptions } from "../../common/offline/search.ts";
import { searchApi, type SearchApi } from "./api.ts";
import {
  DEFAULT_FILTERS,
  type EditedRange,
  type SearchFilters,
  type SearchKind,
  type SearchSort,
  hasActiveFilters,
  nextActive,
} from "./query.ts";
import {
  SEARCH_DEBOUNCE_MS,
  type SearchContext,
  type SearchInternals,
  type SearchState,
  clearDebounceTimer,
  executeSearch,
  initialState,
  isEmptySearch,
  runImmediateSearch,
  scheduleDebouncedSearch,
  setStoreState,
} from "./storeSearch.ts";

export { DEFAULT_FILTERS, hasActiveFilters, nextActive };
export type { EditedRange, SearchFilters, SearchKind, SearchSort };
export { OFFLINE_SEARCH_NOTE, SEARCH_DEBOUNCE_MS, resultsKeyOf } from "./storeSearch.ts";
export type { SearchContext, SearchState } from "./storeSearch.ts";

export interface SearchStoreOptions {
  api?: SearchApi;
  searchOffline?: (opts: SearchCacheOptions) => Promise<SearchHit[]>;
  isOnline?: () => boolean;
  debounceMs?: number;
  now?: () => Date;
  /** Calls `listener` whenever the connection returns; the result unsubscribes. */
  subscribeOnline?: (listener: () => void) => () => void;
}

function onWindowOnline(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("online", listener);
  return () => window.removeEventListener("online", listener);
}

/** Offline answers come from this device only; ask the server again once it is reachable. */
function reconnectWatch(
  internals: SearchInternals,
  subscribe: NonNullable<SearchStoreOptions["subscribeOnline"]>,
): { start: () => void; stop: () => void } {
  let unsubscribe: (() => void) | null = null;
  return {
    start: () => {
      unsubscribe ??= subscribe(() => void runImmediateSearch(internals));
    },
    stop: () => {
      unsubscribe?.();
      unsubscribe = null;
    },
  };
}

export interface SearchStore {
  getState(): SearchState;
  subscribe(listener: () => void): () => void;
  actions: {
    openSearch(): void;
    closeSearch(): void;
    setContext(ctx: SearchContext | null): void;
    setQuery(query: string, ctx?: SearchContext): void;
    setFilters(patch: Partial<SearchFilters>, ctx?: SearchContext): void;
    resetFilters(ctx?: SearchContext): void;
    loadMore(ctx?: SearchContext): Promise<void>;
    searchNow(ctx?: SearchContext): Promise<void>;
    reset(): void;
  };
}

function reopen(internals: SearchInternals): void {
  if (internals.state.open) return;
  setStoreState(internals, { open: true });
  if (internals.activeCtx === null || isEmptySearch(internals.state)) return;
  // Pages may have been trashed since the last open. Without a result key the old hits count as
  // stale (dimmed, not openable by Enter) until the new answer arrives, and a failure drops them.
  setStoreState(internals, { resultsKey: null });
  void runImmediateSearch(internals);
}

function createInternals(opts: SearchStoreOptions): SearchInternals {
  return {
    client: opts.api ?? searchApi,
    searchOffline: opts.searchOffline ?? searchCache,
    isOnline: opts.isOnline ?? (() => (typeof navigator === "undefined" ? true : navigator.onLine !== false)),
    debounceMs: opts.debounceMs ?? SEARCH_DEBOUNCE_MS,
    now: opts.now ?? (() => new Date()),
    listeners: new Set<() => void>(),
    state: initialState(),
    activeCtx: null,
    timer: undefined,
    requestSeq: 0,
  };
}

export function createSearchStore(opts: SearchStoreOptions = {}): SearchStore {
  const internals = createInternals(opts);
  const reconnect = reconnectWatch(internals, opts.subscribeOnline ?? onWindowOnline);

  return {
    getState: () => internals.state,
    subscribe(listener) {
      internals.listeners.add(listener);
      return () => internals.listeners.delete(listener);
    },
    actions: {
      openSearch: () => {
        reconnect.start();
        reopen(internals);
      },
      closeSearch: () => {
        reconnect.stop();
        clearDebounceTimer(internals);
        setStoreState(internals, { open: false });
      },
      setContext: (ctx) => {
        internals.activeCtx = ctx;
      },
      setQuery: (query, ctx) => {
        if (ctx !== undefined) internals.activeCtx = ctx;
        // The server rejects longer queries; a pasted one is cut, so it reads as an ordinary search.
        setStoreState(internals, { query: query.slice(0, SEARCH_Q_MAX) });
        scheduleDebouncedSearch(internals, ctx);
      },
      setFilters: (patch, ctx) => {
        if (ctx !== undefined) internals.activeCtx = ctx;
        setStoreState(internals, { filters: { ...internals.state.filters, ...patch } });
        scheduleDebouncedSearch(internals, ctx);
      },
      resetFilters: (ctx) => {
        if (ctx !== undefined) internals.activeCtx = ctx;
        setStoreState(internals, { filters: { ...DEFAULT_FILTERS } });
        scheduleDebouncedSearch(internals, ctx);
      },
      loadMore: async (ctx) => {
        const resolved = ctx ?? internals.activeCtx;
        const { nextCursor, loading, loadingMore } = internals.state;
        if (resolved === null || nextCursor === null || loading || loadingMore) return;
        await executeSearch(internals, resolved, nextCursor);
      },
      searchNow: (ctx) => runImmediateSearch(internals, ctx),
      reset: () => {
        reconnect.stop();
        clearDebounceTimer(internals);
        internals.requestSeq += 1;
        internals.activeCtx = null;
        setStoreState(internals, initialState());
      },
    },
  };
}

export const searchStore = createSearchStore();

export function openSearch(): void {
  searchStore.actions.openSearch();
}

export function isSearchOpen(): boolean {
  return searchStore.getState().open;
}

export function closeSearch(): void {
  searchStore.actions.closeSearch();
}
