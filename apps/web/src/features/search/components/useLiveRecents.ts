// The stored "recently visited" list without trashed or deleted pages, for Home and Cmd+K. A page in the
// sidebar tree is live; any other one (a database row, or a page that left the tree) is asked of the server.
import { PageDetail, PageId, type UserId, type WorkspaceId } from "@tn/core/contracts";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { ApiError, api } from "../../../common/api/index.ts";
import { getSocket, type SocketEvent } from "../../../common/realtime/index.ts";
import { searchApi } from "../api.ts";
import { useAccount } from "../../account/index.ts";
import { sidebarStore } from "../../sidebar/index.ts";
import { listRecents, liveRecents, readRecentsRaw, setRecentDetail, subscribeRecents, type RecentPageEntry } from "../recents.ts";

export type LiveRecent = RecentPageEntry;

/** The stored recents of a workspace, re-read when they change. */
export function useRecents(userId: UserId | null, workspaceId: WorkspaceId | null): RecentPageEntry[] {
  const raw = useSyncExternalStore(subscribeRecents, () =>
    userId === null ? null : readRecentsRaw(userId),
  );
  return useMemo(
    () => (raw === null || userId === null || workspaceId === null ? [] : listRecents(userId, workspaceId)),
    [raw, userId, workspaceId],
  );
}

const EDITED_LIMIT = 8;

/**
 * Pages edited last, as stand-ins for a browser with no visits of its own (recents are per device).
 * `loading` is true until the server has answered.
 */
export function useRecentlyEdited(enabled: boolean): { entries: RecentPageEntry[]; loading: boolean } {
  const { accountIndex, workspace } = useAccount();
  const [result, setResult] = useState<{ workspaceId: WorkspaceId; entries: RecentPageEntry[] } | null>(null);
  const workspaceId = workspace.id;

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const query = { q: "", sort: "edited", scope: "live", limit: EDITED_LIMIT } as const;
    searchApi
      .search({ account: accountIndex, workspaceId, query })
      .then(({ hits }) =>
        hits.map((hit) => ({
          workspaceId,
          pageId: hit.pageId,
          title: hit.title,
          visitedAt: Date.parse(hit.updatedAt),
          ...(hit.parentTitle === null ? {} : { parentTitle: hit.parentTitle }),
        })),
      )
      // Offline or a server hiccup: nothing to stand in with.
      .catch(() => [])
      .then((entries) => {
        if (!cancelled) setResult({ workspaceId, entries });
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, accountIndex, workspaceId]);

  const current = enabled && result?.workspaceId === workspaceId ? result : null;
  return { entries: current?.entries ?? [], loading: enabled && current === null };
}

interface CheckContext {
  account: number;
  userId: UserId;
  workspaceId: WorkspaceId;
}

function readPage({ account, workspaceId }: CheckContext, pageId: string): Promise<PageDetail> {
  return api().client.get(`/api/v1/workspaces/${workspaceId}/pages/${pageId}`, PageDetail, { account });
}

/** A row's database, or the page holding any other page. */
async function parentTitleOf(ctx: CheckContext, { page, breadcrumbs }: PageDetail): Promise<string | undefined> {
  // Breadcrumbs end with the page itself.
  if (page.parentType !== "collection" || page.collectionId === null) return breadcrumbs.at(-2)?.title;
  const inTree = sidebarStore.getState().pages[PageId.parse(page.collectionId)]?.title;
  if (inTree !== undefined) return inTree;
  return (await readPage(ctx, page.collectionId).catch(() => null))?.page.title;
}

async function isLive(ctx: CheckContext, pageId: PageId): Promise<boolean> {
  const { userId } = ctx;
  try {
    const detail = await readPage(ctx, pageId);
    const { page } = detail;
    if (page.trashedAt !== null) return false;
    const parentTitle = await parentTitleOf(ctx, detail);
    setRecentDetail(userId, { pageId, title: page.title, parentTitle, icon: page.icon });
    return true;
  } catch (err) {
    // Offline or a server hiccup says nothing about the page: keep it.
    return !(err instanceof ApiError && err.status === 404);
  }
}

type Verdicts = Readonly<Record<string, boolean | undefined>>;

function goneVerdicts(pageIds: readonly PageId[]): Verdicts {
  return Object.fromEntries(pageIds.map((id) => [id, false]));
}

type TrashEvent = Extract<SocketEvent, { event: "page.trashed" | "page.deleted" | "page.restored" }>;

/** Whether the event moves one of `pageIds` into or out of the trash. */
function changesTrash(event: SocketEvent, pageIds: readonly PageId[]): event is TrashEvent {
  if (event.event !== "page.trashed" && event.event !== "page.deleted" && event.event !== "page.restored") return false;
  return event.pageIds.some((id) => pageIds.includes(id));
}

/**
 * `entries` that still exist, with the tree's current title and icon. One the server has not answered
 * for yet is hidden, or listed with `keepUnchecked` (a keyboard list must not reorder under Enter).
 */
export function useLiveRecents(
  entries: readonly RecentPageEntry[],
  { enabled = true, keepUnchecked = false }: { enabled?: boolean; keepUnchecked?: boolean } = {},
): { entries: LiveRecent[]; checking: boolean } {
  const { accountIndex, userId, workspace } = useAccount();
  const pages = useSyncExternalStore(sidebarStore.subscribe, () => sidebarStore.getState().pages);
  const loaded = useSyncExternalStore(sidebarStore.subscribe, () => sidebarStore.getState().loaded);
  const [verdicts, setVerdicts] = useState<Verdicts>({});
  // Bumped to ask again: a check sent while its page was being trashed can answer "live".
  const [recheck, setRecheck] = useState(0);
  const candidates = useMemo(() => liveRecents(entries, { loaded, pages }), [entries, loaded, pages]);
  const unknown = candidates.filter((entry) => pages[entry.pageId] === undefined);
  const unknownKey = enabled ? unknown.map((entry) => entry.pageId).join(",") : "";

  useEffect(() => {
    if (!enabled) setVerdicts({});
  }, [enabled]);

  useEffect(() => {
    if (unknownKey === "") return;
    let cancelled = false;
    const ctx = { account: accountIndex, userId, workspaceId: workspace.id };
    const pageIds = unknownKey.split(",").map((id) => PageId.parse(id));
    const unsubscribe = getSocket(accountIndex, userId, workspace.id).subscribe((event) => {
      if (!changesTrash(event, pageIds)) return;
      // Gone at once; the new check below is what brings a restored one back.
      if (event.event !== "page.restored") setVerdicts((current) => ({ ...current, ...goneVerdicts(event.pageIds) }));
      setRecheck((n) => n + 1);
    });
    for (const pageId of pageIds) {
      void isLive(ctx, pageId).then((live) => {
        if (!cancelled) setVerdicts((current) => ({ ...current, [pageId]: live }));
      });
    }
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [unknownKey, recheck, accountIndex, userId, workspace.id]);

  const live = useMemo(
    () =>
      candidates.flatMap((entry) => {
        const page = pages[entry.pageId];
        if (page === undefined) return (verdicts[entry.pageId] ?? keepUnchecked) ? [entry] : [];
        // No tree icon means none: an empty string hides a stored one that was removed.
        return [{ ...entry, title: page.title, icon: page.icon ?? "" }];
      }),
    [candidates, pages, verdicts, keepUnchecked],
  );
  return { entries: live, checking: unknown.some((entry) => verdicts[entry.pageId] === undefined) };
}
