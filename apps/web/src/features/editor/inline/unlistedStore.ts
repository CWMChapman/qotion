// Pages mentioned in a body that the sidebar tree does not hold: a database row or another team's page (title and icon),
// or a trashed, deleted or unreadable one (`gone`). One cache, request and socket subscription for all the chips.
import { PageDetail, type PageId, type UserId, type WorkspaceId } from "@tn/core/contracts";
import { api, ApiError } from "../../../common/api/index.ts";
import { getSocket, type SocketEvent, type SocketEventHandler } from "../../../common/realtime/index.ts";

export type UnlistedPage = { gone: true } | { gone: false; title: string; icon: string | null };

export interface UnlistedScope {
  account: number;
  userId: UserId;
  workspaceId: WorkspaceId;
}

export interface UnlistedDeps {
  load(scope: UnlistedScope, id: PageId): Promise<UnlistedPage>;
  subscribe(scope: UnlistedScope, handler: SocketEventHandler): () => void;
}

interface Entry {
  value: UnlistedPage | null;
  listeners: Set<() => void>;
  loading: boolean;
  /** An event arrived while loading: what comes back may predate it. */
  again: boolean;
}

interface Scoped {
  scope: UnlistedScope;
  entries: Map<PageId, Entry>;
  off: (() => void) | null;
}

function scopeKey({ account, userId, workspaceId }: UnlistedScope): string {
  return `${account}:${userId}:${workspaceId}`;
}

function names(event: SocketEvent, id: PageId): boolean {
  if ("pageId" in event && event.pageId === id) return true;
  return "pageIds" in event && Array.isArray(event.pageIds) && event.pageIds.includes(id);
}

export function createUnlistedStore(deps: UnlistedDeps) {
  const scopes = new Map<string, Scoped>();

  async function load(scoped: Scoped, id: PageId, entry: Entry): Promise<void> {
    if (entry.loading) {
      entry.again = true;
      return;
    }
    entry.loading = true;
    do {
      entry.again = false;
      try {
        const value = await deps.load(scoped.scope, id);
        if (!entry.again) entry.value = value;
      } catch {
        // The failure says nothing about the page: keep what is shown.
      }
    } while (entry.again);
    entry.loading = false;
    for (const listener of entry.listeners) listener();
  }

  function onEvent(scoped: Scoped, event: SocketEvent): void {
    if (!event.event.startsWith("page.")) return;
    for (const [id, entry] of scoped.entries) {
      if (entry.listeners.size > 0 && names(event, id)) void load(scoped, id, entry);
    }
  }

  return {
    get(scope: UnlistedScope, id: PageId): UnlistedPage | null {
      return scopes.get(scopeKey(scope))?.entries.get(id)?.value ?? null;
    },

    /** The first listener of a page (re)loads it; a cached value is shown meanwhile. */
    subscribe(scope: UnlistedScope, id: PageId, listener: () => void): () => void {
      const key = scopeKey(scope);
      const scoped: Scoped = scopes.get(key) ?? { scope, entries: new Map(), off: null };
      scopes.set(key, scoped);
      const entry = scoped.entries.get(id) ?? { value: null, listeners: new Set(), loading: false, again: false };
      scoped.entries.set(id, entry);
      entry.listeners.add(listener);
      scoped.off ??= deps.subscribe(scope, (event) => onEvent(scoped, event));
      if (entry.listeners.size === 1) void load(scoped, id, entry);
      return () => {
        entry.listeners.delete(listener);
        if ([...scoped.entries.values()].some((other) => other.listeners.size > 0)) return;
        scoped.off?.();
        scoped.off = null;
      };
    },
  };
}

export const unlistedStore = createUnlistedStore({
  async load({ account, workspaceId }, id) {
    try {
      const { page } = await api().client.get(`/api/v1/workspaces/${workspaceId}/pages/${id}`, PageDetail, { account });
      return page.trashedAt === null ? { gone: false, title: page.title, icon: page.icon } : { gone: true };
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return { gone: true };
      throw err;
    }
  },
  subscribe: ({ account, userId, workspaceId }, handler) => getSocket(account, userId, workspaceId).subscribe(handler),
});
