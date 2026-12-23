// The search request machinery behind store.ts: state shape, debounce, online and offline runs.
import type { SearchHit, UserId, WorkspaceId } from "@tn/core/contracts";
import { ApiError } from "../../common/api/index.ts";
import { OFFLINE_NOT_CACHED, isOfflineError } from "../../common/offline/errors.ts";
import type { SearchCacheOptions } from "../../common/offline/search.ts";
import type { SearchApi } from "./api.ts";
import { type SearchFilters, DEFAULT_FILTERS, buildApiQuery, hasActiveFilters } from "./query.ts";

export const SEARCH_DEBOUNCE_MS = 150;
export const OFFLINE_SEARCH_NOTE = "Offline — showing pages opened on this device";

export interface SearchContext {
  account: number;
  workspaceId: WorkspaceId;
  userId?: UserId;
}

export interface SearchState {
  open: boolean;
  query: string;
  filters: SearchFilters;
  hits: readonly SearchHit[];
  /** The query and filters `hits` answer; null when there are none. */
  resultsKey: string | null;
  /** The query `hits` answer. Unlike `resultsKey` it stays while a reopen asks again. */
  resultsQuery: string;
  nextCursor: string | null;
  loading: boolean;
  loadingMore: boolean;
  offline: boolean;
  offlineNote: string | null;
  error: string | null;
}

export function initialState(): SearchState {
  return {
    open: false,
    query: "",
    filters: { ...DEFAULT_FILTERS },
    hits: [],
    resultsKey: null,
    resultsQuery: "",
    nextCursor: null,
    loading: false,
    loadingMore: false,
    offline: false,
    offlineNote: null,
    error: null,
  };
}

export function resultsKeyOf(query: string, filters: SearchFilters): string {
  return JSON.stringify([query.trim(), filters]);
}

function toErrorMessage(err: unknown): string {
  if (err instanceof ApiError || err instanceof Error) return err.message;
  return "Search failed";
}

export function isEmptySearch(state: SearchState): boolean {
  return state.query.trim() === "" && !hasActiveFilters(state.filters);
}

export interface SearchInternals {
  client: SearchApi;
  searchOffline: (opts: SearchCacheOptions) => Promise<SearchHit[]>;
  isOnline: () => boolean;
  debounceMs: number;
  now: () => Date;
  listeners: Set<() => void>;
  state: SearchState;
  activeCtx: SearchContext | null;
  timer: ReturnType<typeof setTimeout> | undefined;
  requestSeq: number;
}

export function setStoreState(ctx: SearchInternals, patch: Partial<SearchState>): void {
  ctx.state = { ...ctx.state, ...patch };
  for (const listener of ctx.listeners) listener();
}

export function clearDebounceTimer(ctx: SearchInternals): void {
  if (ctx.timer !== undefined) {
    clearTimeout(ctx.timer);
    ctx.timer = undefined;
  }
}

function clearResults(internals: SearchInternals): void {
  internals.requestSeq += 1;
  setStoreState(internals, {
    hits: [],
    resultsKey: null,
    resultsQuery: "",
    nextCursor: null,
    loading: false,
    loadingMore: false,
    offline: false,
    offlineNote: null,
    error: null,
  });
}

async function runOfflineSearch(
  internals: SearchInternals,
  ctx: SearchContext,
  seq: number,
): Promise<void> {
  const { query } = internals.state;
  const resultsKey = resultsKeyOf(query, internals.state.filters);
  const hits =
    ctx.userId === undefined
      ? []
      : await internals.searchOffline({
          userId: ctx.userId,
          workspaceId: ctx.workspaceId,
          q: query,
        });
  if (seq !== internals.requestSeq) return;
  setStoreState(internals, {
    hits,
    resultsKey,
    resultsQuery: query,
    nextCursor: null,
    loading: false,
    loadingMore: false,
    offline: true,
    offlineNote: OFFLINE_SEARCH_NOTE,
    error: null,
  });
}

export async function executeSearch(
  internals: SearchInternals,
  ctx: SearchContext,
  cursor?: string,
): Promise<void> {
  const seq = ++internals.requestSeq;
  const isLoadMore = cursor !== undefined;
  const { query } = internals.state;
  const resultsKey = resultsKeyOf(query, internals.state.filters);
  setStoreState(internals, isLoadMore ? { loadingMore: true, error: null } : { loading: true, error: null });
  if (!internals.isOnline()) {
    await runOfflineSearch(internals, ctx, seq);
    return;
  }
  try {
    const res = await internals.client.search({
      workspaceId: ctx.workspaceId,
      account: ctx.account,
      query: buildApiQuery({ query: internals.state.query, filters: internals.state.filters, now: internals.now, cursor }),
    });
    if (seq !== internals.requestSeq) return;
    setStoreState(internals, {
      hits: isLoadMore ? [...internals.state.hits, ...res.hits] : res.hits,
      resultsKey,
      resultsQuery: query,
      nextCursor: res.nextCursor,
      loading: false,
      loadingMore: false,
      offline: false,
      offlineNote: null,
      error: null,
    });
  } catch (err) {
    if (seq !== internals.requestSeq) return;
    if ((isOfflineError(err) && err.code === OFFLINE_NOT_CACHED) || !internals.isOnline()) {
      await runOfflineSearch(internals, ctx, seq);
      return;
    }
    // Hits for another query must not stay openable under the error.
    const outdated = internals.state.resultsKey !== resultsKey;
    setStoreState(internals, {
      ...(outdated ? { hits: [], resultsKey: null, resultsQuery: "", nextCursor: null } : {}),
      loading: false,
      loadingMore: false,
      offline: false,
      offlineNote: null,
      error: toErrorMessage(err),
    });
  }
}

export function scheduleDebouncedSearch(internals: SearchInternals, explicitCtx?: SearchContext): void {
  clearDebounceTimer(internals);
  const ctx = explicitCtx ?? internals.activeCtx;
  if (isEmptySearch(internals.state)) {
    clearResults(internals);
    return;
  }
  if (ctx === null) return;
  setStoreState(internals, { loading: true, error: null });
  internals.timer = setTimeout(() => {
    internals.timer = undefined;
    void executeSearch(internals, ctx);
  }, internals.debounceMs);
}

export async function runImmediateSearch(internals: SearchInternals, explicitCtx?: SearchContext): Promise<void> {
  clearDebounceTimer(internals);
  const resolved = explicitCtx ?? internals.activeCtx;
  if (resolved === null) return;
  if (isEmptySearch(internals.state)) {
    clearResults(internals);
    return;
  }
  await executeSearch(internals, resolved);
}
