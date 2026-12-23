import type { SearchHit, TeamSummary, UserId } from "@tn/core/contracts";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { requestPageFocus } from "../../../common/focus/index.ts";
import { navigate, pagePath } from "../../../common/routing/index.ts";
import { type AccountState, useAccountStore } from "../../account/index.ts";
import { sidebarStore } from "../../sidebar/index.ts";
import { pageFacts, type PageIndex } from "../location.ts";
import { recentGroup } from "../recents.ts";
import { hasActiveFilters, nextActive, resultsKeyOf, searchStore, type SearchContext } from "../store.ts";
import { useSearchStore } from "../useStore.ts";
import { type LiveRecent, useLiveRecents, useRecentlyEdited, useRecents } from "./useLiveRecents.ts";
import { isTitleOnlyMatch } from "./marks.ts";
import { useRecentsTreeSync } from "./useRecentsTreeSync.ts";

export interface DisplayItem {
  key: string;
  pageId: string;
  title: string;
  kind: SearchHit["kind"];
  parentTitle: string | null;
  snippet: string | null;
  updatedAt?: string;
  icon: string | null;
  isDatabase: boolean;
  /** Section heading, for recents only. */
  group?: string;
}

export interface SearchPanelModel {
  query: string;
  filters: ReturnType<typeof searchStore.getState>["filters"];
  items: readonly DisplayItem[];
  /** The query `items` answer: marks follow it, so rows do not change while the next one loads. */
  markQuery: string;
  showRecents: boolean;
  cur: number;
  loading: boolean;
  /** `items` still answer an earlier query; they must not be opened by keyboard. */
  stale: boolean;
  loadingMore: boolean;
  nextCursor: string | null;
  offlineNote: string | null;
  error: string | null;
  userId: UserId | null;
  workspaceName: string;
  teams: readonly TeamSummary[];
  ctx: SearchContext | undefined;
  setActive: (index: number) => void;
  /** Enter on stale results: `open` gets the top hit once this query's answer lands. */
  holdEnter: (open: (item: DisplayItem) => void) => void;
  moveActive: (delta: number) => void;
  navigateTo: (pageId: string) => void;
  openInNewTab: (pageId: string) => void;
}

function buildItems(params: {
  showRecents: boolean;
  recents: readonly LiveRecent[];
  hits: readonly SearchHit[];
  index: PageIndex;
  query: string;
}): DisplayItem[] {
  const { showRecents, recents, hits, index, query } = params;
  if (showRecents) {
    return recents.map((r) => {
      const facts = pageFacts(index, r.pageId);
      return {
        key: `recent-${r.pageId}`,
        pageId: r.pageId,
        title: r.title,
        kind: "page" as const,
        parentTitle: facts.path ?? r.parentTitle ?? null,
        snippet: null,
        icon: r.icon ?? null,
        isDatabase: facts.isDatabase,
        group: recentGroup(r.visitedAt),
      };
    });
  }
  return hits.map((h) => {
    const facts = pageFacts(index, h.pageId);
    return {
      key: h.pageId,
      pageId: h.pageId,
      title: h.title,
      kind: h.kind,
      parentTitle: facts.path ?? h.parentTitle,
      snippet: isTitleOnlyMatch(h.title, h.snippet, query) ? null : h.snippet,
      updatedAt: h.updatedAt,
      icon: facts.icon,
      isDatabase: facts.isDatabase,
    };
  });
}

function usePageIndex(): PageIndex {
  const pages = useSyncExternalStore(sidebarStore.subscribe, () => sidebarStore.getState().pages);
  const teams = useSyncExternalStore(sidebarStore.subscribe, () => sidebarStore.getState().teams);
  const databaseIds = useSyncExternalStore(sidebarStore.subscribe, () => sidebarStore.getState().databaseIds);
  return useMemo(() => ({ pages, teams, databaseIds }), [pages, teams, databaseIds]);
}

function deriveAccount(
  current: AccountState["current"],
  workspace: AccountState["workspace"],
) {
  if (current === null || workspace === null) {
    return {
      userId: current?.user.userId ?? null,
      workspaceId: null,
      workspaceSlug: "",
      workspaceName: "workspace",
      teams: [],
      accountIndex: current?.index ?? 0,
      ctx: undefined,
    };
  }
  return {
    userId: current.user.userId,
    workspaceId: workspace.workspace.id,
    workspaceSlug: workspace.workspace.slug,
    workspaceName: workspace.workspace.name,
    teams: workspace.teams,
    accountIndex: current.index,
    ctx: { account: current.index, workspaceId: workspace.workspace.id, userId: current.user.userId },
  };
}

function hrefFor(account: { accountIndex: number; workspaceSlug: string }, pageId: string): string | null {
  if (account.workspaceSlug === "") return null;
  return pagePath({ n: String(account.accountIndex), slug: account.workspaceSlug }, pageId);
}

function useSearchAccount() {
  const current = useAccountStore((s) => s.current);
  const workspace = useAccountStore((s) => s.workspace);
  return useMemo(() => deriveAccount(current, workspace), [current, workspace]);
}

interface HeldEnterState {
  enabled: boolean;
  key: string;
  resultsKey: string | null;
  loading: boolean;
  top: DisplayItem | undefined;
}

/** An Enter pressed before the results arrived; dropped when the query or filters change. */
function useHeldEnter({ enabled, key, resultsKey, loading, top }: HeldEnterState): SearchPanelModel["holdEnter"] {
  const held = useRef<{ key: string; open: (item: DisplayItem) => void } | null>(null);
  useEffect(() => {
    const pending = held.current;
    if (pending === null) return;
    if (enabled && pending.key === key && loading) return;
    held.current = null;
    if (enabled && pending.key === key && resultsKey === key && top !== undefined) pending.open(top);
  }, [enabled, key, resultsKey, loading, top]);
  return (open) => {
    held.current = { key, open };
  };
}

/** `enabled`: the panel is on screen (the palette while open, the /search page always). */
export function useSearchPanel(enabled: boolean): SearchPanelModel {
  const query = useSearchStore((s) => s.query);
  const resultsQuery = useSearchStore((s) => s.resultsQuery);
  const filters = useSearchStore((s) => s.filters);
  const hits = useSearchStore((s) => s.hits);
  const nextCursor = useSearchStore((s) => s.nextCursor);
  const loading = useSearchStore((s) => s.loading);
  const loadingMore = useSearchStore((s) => s.loadingMore);
  const offlineNote = useSearchStore((s) => s.offlineNote);
  const error = useSearchStore((s) => s.error);
  const account = useSearchAccount();
  const index = usePageIndex();
  const resultsKey = useSearchStore((s) => s.resultsKey);
  useRecentsTreeSync(account.userId);
  const [active, setActive] = useState(0);

  const showRecents = query.trim() === "" && !hasActiveFilters(filters);
  const visited = useRecents(account.userId, account.workspaceId);
  const fallback = useRecentlyEdited(enabled && showRecents && visited.length === 0);
  const stored = visited.length === 0 ? fallback.entries : visited;
  // Disabled while closed, so every opening asks the server again.
  const { entries: recents } = useLiveRecents(stored, { enabled: enabled && showRecents, keepUnchecked: true });
  const items = useMemo(
    () => buildItems({ showRecents, recents, hits, index, query: resultsQuery }),
    [showRecents, recents, hits, index, resultsQuery],
  );
  const cur = items.length === 0 ? 0 : Math.min(active, items.length - 1);

  const key = resultsKeyOf(query, filters);
  const holdEnter = useHeldEnter({ enabled, key, resultsKey, loading, top: items[0] });

  return {
    query,
    filters,
    items,
    markQuery: resultsQuery,
    showRecents,
    cur,
    loading,
    stale: !showRecents && loading && resultsKey !== key,
    loadingMore,
    nextCursor,
    offlineNote,
    error,
    userId: account.userId,
    workspaceName: account.workspaceName,
    teams: account.teams,
    ctx: account.ctx,
    setActive,
    holdEnter,
    moveActive: (delta) => setActive(nextActive(cur, delta, items.length)),
    navigateTo: (pageId) => {
      const path = hrefFor(account, pageId);
      if (path === null) return;
      // Not on touch: a caret would raise the keyboard over the page.
      if (typeof window.matchMedia !== "function" || !window.matchMedia("(hover: none)").matches) requestPageFocus(pageId);
      navigate(path);
    },
    openInNewTab: (pageId) => {
      const path = hrefFor(account, pageId);
      if (path !== null) window.open(path, "_blank", "noopener");
    },
  };
}
