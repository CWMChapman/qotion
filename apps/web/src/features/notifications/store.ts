import type { NotificationId, PageId, WatchState } from "@tn/core/contracts";
import { type ArchiveTarget, type NotificationsApi, notificationsApi } from "./api.ts";
import { archiveAction, handleNoticeAction } from "./changes.ts";
import { errorMessage, type Internals, loadList, loadMoreAction, refreshCountAction, setState } from "./list.ts";
import type { NotificationsContext, NotificationsState, PushContext } from "./types.ts";
import { loadWatchAction, setWatchAction, type WatchInternals } from "./watch.ts";
import { randomUuid } from "../../common/id/randomUuid.ts";

export type { NotificationsContext, NotificationsState, WatchEntry } from "./types.ts";

export interface NotificationsStore {
  getState(): NotificationsState;
  subscribe(listener: () => void): () => void;
  actions: {
    load(ctx: NotificationsContext, opts?: { unreadOnly?: boolean }): Promise<void>;
    loadMore(): Promise<void>;
    setUnreadOnly(unreadOnly: boolean): Promise<void>;
    setArchived(archived: boolean): Promise<void>;
    /** Fetches the list again: reconnect, reset, and each time the panel opens. */
    reload(): Promise<void>;
    archive(target: ArchiveTarget): Promise<void>;
    refreshCount(): Promise<void>;
    markRead(id: NotificationId): Promise<void>;
    markAllRead(): Promise<void>;
    loadWatch(ctx: PushContext, pageId: PageId): Promise<void>;
    setWatch(ctx: PushContext, pageId: PageId, state: WatchState): Promise<boolean>;
    handleNotice(notice: unknown): Promise<void>;
    handleCaughtUp(): Promise<void>;
    handleReset(): Promise<void>;
    setToast(message: string | null): void;
    clearError(): void;
  };
}

export interface NotificationsStoreOptions {
  api?: NotificationsApi;
  newId?: () => string;
  now?: () => Date;
}

function initialState(): NotificationsState {
  return {
    workspaceId: null,
    items: [],
    nextCursor: null,
    unreadCount: 0,
    unreadOnly: false,
    archived: false,
    loading: false,
    loadingMore: false,
    error: null,
    toast: null,
    watches: {},
  };
}

async function markReadAction(internals: Internals, id: NotificationId): Promise<void> {
  const ctx = internals.ctx;
  if (ctx === null) return;
  const prevItems = internals.state.items;
  const prevUnread = internals.state.unreadCount;
  const target = prevItems.find((item) => item.id === id);
  if (target !== undefined && target.readAt !== null) return;

  const at = internals.now().toISOString();
  const nextItems = prevItems.map((item) => (item.id === id ? { ...item, readAt: at } : item));
  // Archived rows are not part of the unread count.
  const counted = target !== undefined && !internals.state.archived;
  const nextUnread = counted ? Math.max(0, prevUnread - 1) : prevUnread;
  // A list still in flight predates this and would bring the row back as unread: drop it.
  const superseded = internals.state.loading;
  if (superseded) internals.loadSeq += 1;
  setState(internals, { items: nextItems, unreadCount: nextUnread, loading: false, error: null });

  try {
    const res = await internals.api.markRead(ctx, { ids: [id] }, internals.newId());
    setState(internals, { unreadCount: res.unreadCount });
    if (superseded) await loadList(internals, ctx);
  } catch (err) {
    setState(internals, { items: prevItems, unreadCount: prevUnread, error: errorMessage(err) });
  }
}

async function markAllReadAction(internals: Internals): Promise<void> {
  const ctx = internals.ctx;
  if (ctx === null) return;
  const prevItems = internals.state.items;
  const prevUnread = internals.state.unreadCount;
  const at = internals.now().toISOString();
  const nextItems = prevItems.map((item) => (item.readAt === null ? { ...item, readAt: at } : item));
  // A list still in flight predates this and would bring the rows back as unread: drop it.
  const superseded = internals.state.loading;
  if (superseded) internals.loadSeq += 1;
  setState(internals, { items: nextItems, unreadCount: 0, loading: false, error: null });

  try {
    const res = await internals.api.markRead(ctx, { all: true }, internals.newId());
    setState(internals, { unreadCount: res.unreadCount });
    if (superseded) await loadList(internals, ctx);
  } catch (err) {
    setState(internals, { items: prevItems, unreadCount: prevUnread, error: errorMessage(err) });
  }
}

async function showFilter(internals: Internals, filter: { unreadOnly: boolean; archived: boolean }): Promise<void> {
  // The inbox and the archive are different rows: never show one under the other's name.
  const switched = internals.state.archived !== filter.archived;
  setState(internals, switched ? { ...filter, items: [], nextCursor: null } : filter);
  if (internals.ctx !== null) await loadList(internals, internals.ctx);
}

export function createNotificationsStore(options: NotificationsStoreOptions = {}): NotificationsStore {
  const internals: Internals = {
    api: options.api ?? notificationsApi,
    newId: options.newId ?? (() => randomUuid()),
    now: options.now ?? (() => new Date()),
    ctx: null,
    state: initialState(),
    listeners: new Set(),
    loadSeq: 0,
  };

  const watchInternals: WatchInternals = {
    api: internals.api,
    get state() {
      return internals.state;
    },
    setState: (patch) => setState(internals, patch),
  };

  const reload = async (): Promise<void> => {
    if (internals.ctx !== null) await loadList(internals, internals.ctx);
  };

  return {
    getState: () => internals.state,
    subscribe: (listener) => {
      internals.listeners.add(listener);
      return () => {
        internals.listeners.delete(listener);
      };
    },
    actions: {
      load: async (ctx, opts) => {
        const switched = internals.state.workspaceId !== ctx.workspaceId;
        internals.ctx = ctx;
        if (switched) setState(internals, { workspaceId: ctx.workspaceId, items: [], nextCursor: null, unreadCount: 0, archived: false });
        if (opts?.unreadOnly !== undefined) setState(internals, { unreadOnly: opts.unreadOnly });
        await loadList(internals, ctx);
      },
      loadMore: () => loadMoreAction(internals),
      setUnreadOnly: (unreadOnly) => showFilter(internals, { unreadOnly, archived: false }),
      setArchived: (archived) => showFilter(internals, { unreadOnly: false, archived }),
      reload,
      archive: (target) => archiveAction(internals, target),
      refreshCount: () => refreshCountAction(internals),
      markRead: (id) => markReadAction(internals, id),
      markAllRead: () => markAllReadAction(internals),
      loadWatch: (ctx, pageId) => loadWatchAction(watchInternals, ctx, pageId),
      setWatch: (ctx, pageId, next) => setWatchAction(watchInternals, { ctx, pageId, next }),
      handleNotice: (notice) => handleNoticeAction(internals, notice),
      handleCaughtUp: reload,
      handleReset: reload,
      setToast: (toast) => setState(internals, { toast }),
      clearError: () => setState(internals, { error: null }),
    },
  };
}
