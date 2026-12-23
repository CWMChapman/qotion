// Keeps the open page in step with writes made elsewhere: the sidebar (same tab), /ws page events (other
// tabs and users), and the browser hiding the page (flush the title).
import type { PageDetail, PageId } from "@tn/core/contracts";
import { ApiError } from "../../common/api/index.ts";
import { getPending, subscribePending } from "../../common/offline/pending.ts";
import { getSocket, type Socket, type SocketEvent } from "../../common/realtime/index.ts";
import { sidebarStore } from "../sidebar/index.ts";
import { clearTrashedPending } from "./actions.ts";
import type { PageContext } from "./api.ts";
import { definedSettings, overlayPending, type PageSettings } from "./pageSettings.ts";
import { clearTimer, flushOnHide, setState, type Internals } from "./titleSave.ts";

export interface TreeEntry {
  title: string;
  icon: string | null;
  version: number;
  teamId: string;
  parentPageId: PageId | null;
}

export interface SyncSources {
  tree: {
    getState(): { pages: Readonly<Record<string, TreeEntry | undefined>>; lastTrashed: PageId | null };
    subscribe(listener: () => void): () => void;
  };
  socket(ctx: PageContext): Pick<Socket, "subscribe" | "onReset"> | null;
  isTitleFocused(): boolean;
}

export const defaultSources: SyncSources = {
  tree: {
    getState: () => sidebarStore.getState(),
    subscribe: (listener) => sidebarStore.subscribe(listener),
  },
  socket: (ctx) => (typeof window === "undefined" ? null : getSocket(ctx.account, ctx.userId, ctx.workspaceId)),
  isTitleFocused: () =>
    typeof document !== "undefined" && document.activeElement?.getAttribute("aria-label") === "Page title",
};

type Remote = Pick<TreeEntry, "version"> & PageSettings & { title?: string; icon?: string | null };

interface Link {
  internals: Internals;
  sources: SyncSources;
  /** A remote title held back while the title field has focus. */
  deferred: { pageId: PageId; remote: Remote } | null;
  refreshSeq: number;
}

const isWriting = (internals: Internals): boolean => internals.pendingSave !== null || internals.inFlight !== null;

/** Whether a remote change brings nothing but what the page already shows. */
function isShown(page: PageDetail["page"], remote: { settings: PageSettings; icon: string | null; version: number }): boolean {
  return Object.keys(remote.settings).length === 0 && remote.icon === page.icon && remote.version === page.version;
}

/** A title on the wire or being edited holds back title, icon and version; settings are separate fields and apply now. */
function adoptSettings(internals: Internals, detail: PageDetail, settings: PageSettings): void {
  setState(internals, { detail: { ...detail, page: overlayPending(internals, { ...detail.page, ...settings }) } });
}

function adopt(link: Link, pageId: PageId, remote: Remote): void {
  const { internals, sources } = link;
  const { detail, draftTitle } = internals.state;
  if (detail === null || detail.page.id !== pageId || remote.version < detail.page.version) return;
  const settings = definedSettings(remote);
  if (isWriting(internals)) {
    adoptSettings(internals, detail, settings);
    return;
  }
  const title = remote.title ?? detail.page.title;
  const icon = remote.icon === undefined ? detail.page.icon : remote.icon;
  if (title === draftTitle && isShown(detail.page, { settings, icon, version: remote.version })) return;
  if (title !== draftTitle && sources.isTitleFocused()) {
    adoptSettings(internals, detail, settings);
    link.deferred = { pageId, remote };
    return;
  }
  internals.savedTitle = title;
  const page = overlayPending(internals, { ...detail.page, ...settings, title, icon, version: remote.version });
  setState(internals, { draftTitle: title, detail: { ...detail, page } });
}

async function refresh(link: Link, pageId: PageId): Promise<void> {
  const { internals } = link;
  const ctx = internals.ctx;
  if (ctx === null || internals.state.pageId !== pageId || internals.state.detail === null) return;
  const seq = ++link.refreshSeq;
  const load = internals.requestSeq;
  const stale = (): boolean => seq !== link.refreshSeq || load !== internals.requestSeq;
  try {
    const detail = await internals.api.get(ctx, pageId);
    if (stale()) return;
    const draft = internals.state.draftTitle;
    // A title being typed stays; its save rebases on the new version.
    const keepDraft = isWriting(internals) && draft !== null;
    if (!keepDraft) internals.savedTitle = detail.page.title;
    const title = keepDraft ? draft : detail.page.title;
    setState(internals, { draftTitle: title, detail: { ...detail, page: overlayPending(internals, { ...detail.page, title }) } });
  } catch (err) {
    if (stale() || !(err instanceof ApiError) || err.status !== 404) return;
    clearTimer(internals);
    internals.pendingSave = null;
    setState(internals, { detail: null, missing: true });
  }
}

function concernsOpenPage(link: Link, ids: readonly PageId[]): boolean {
  const { pageId, detail } = link.internals.state;
  if (pageId === null) return false;
  return ids.includes(pageId) || (detail?.breadcrumbs.some((crumb) => ids.includes(crumb.id)) ?? false);
}

function onEvent(link: Link, event: SocketEvent): void {
  const pageId = link.internals.state.pageId;
  if (pageId === null) return;
  switch (event.event) {
    case "page.updated":
      if (event.pageId === pageId) adopt(link, pageId, { ...event.changed, version: event.version });
      else if (concernsOpenPage(link, [event.pageId])) void refresh(link, pageId);
      return;
    case "page.moved":
      if (concernsOpenPage(link, [event.pageId, ...event.movedIds])) void refresh(link, pageId);
      return;
    case "page.trashed":
    case "page.restored":
    case "page.deleted":
    case "page.left":
      if (concernsOpenPage(link, event.pageIds)) void refresh(link, pageId);
      return;
    default:
  }
}

function onTreeEntry(link: Link, pageId: PageId, change: { was?: TreeEntry; is?: TreeEntry }): boolean {
  const { was, is } = change;
  if (was !== undefined && is !== undefined && was !== is) {
    if (was.title !== is.title || was.icon !== is.icon || was.version !== is.version) adopt(link, pageId, is);
  }
  return was?.parentPageId !== is?.parentPageId || was?.teamId !== is?.teamId;
}

function watchTree(link: Link): () => void {
  const { tree } = link.sources;
  let previous = tree.getState();
  return tree.subscribe(() => {
    const next = tree.getState();
    const before = previous;
    previous = next;
    const pageId = link.internals.state.pageId;
    if (pageId === null) return;
    const relocated = onTreeEntry(link, pageId, { was: before.pages[pageId], is: next.pages[pageId] });
    if (relocated || before.lastTrashed !== next.lastTrashed) void refresh(link, pageId);
  });
}

/** While the open page is in Trash its editor updates are refused, so they must not count as "syncing". */
function watchTrashedPending(internals: Internals): () => void {
  const check = (): void => {
    const { detail } = internals.state;
    // Store changes are frequent; only touch IndexedDB when something is actually pending.
    if (getPending().docs === 0 || internals.ctx === null || detail === null || detail.page.trashedAt === null) return;
    void clearTrashedPending(internals.ctx.userId, detail.page.id);
  };
  const offPending = subscribePending(check);
  internals.listeners.add(check);
  return () => {
    offPending();
    internals.listeners.delete(check);
  };
}

function watchDocument(link: Link): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") return () => {};
  const unload = (): void => flushOnHide(link.internals, { unloading: true });
  const visibility = (): void => {
    if (document.visibilityState === "hidden") flushOnHide(link.internals, { unloading: false });
  };
  const blur = (): void => {
    // After the focus has actually left the field.
    setTimeout(() => {
      const held = link.deferred;
      link.deferred = null;
      if (held !== null) adopt(link, held.pageId, held.remote);
    }, 0);
  };
  window.addEventListener("pagehide", unload);
  document.addEventListener("visibilitychange", visibility);
  document.addEventListener("focusout", blur);
  return () => {
    window.removeEventListener("pagehide", unload);
    document.removeEventListener("visibilitychange", visibility);
    document.removeEventListener("focusout", blur);
  };
}

export interface PageSync {
  refresh(pageId: PageId): Promise<void>;
  attach(ctx: PageContext): void;
  detach(): void;
}

export function createPageSync(internals: Internals, sources: SyncSources): PageSync {
  const link: Link = { internals, sources, deferred: null, refreshSeq: 0 };
  let offs: Array<() => void> = [];
  const detach = (): void => {
    for (const off of offs) off();
    offs = [];
    link.deferred = null;
  };
  return {
    refresh: (pageId) => refresh(link, pageId),
    attach(ctx) {
      detach();
      offs = [watchTree(link), watchTrashedPending(internals), watchDocument(link)];
      const socket = sources.socket(ctx);
      if (socket === null) return;
      offs.push(socket.subscribe((event) => onEvent(link, event)));
      offs.push(
        socket.onReset(() => {
          if (internals.state.pageId !== null) void refresh(link, internals.state.pageId);
        }),
      );
    },
    detach,
  };
}
