import type { FavoriteItem, PageId } from "@tn/core/contracts";
import type { SocketEvent } from "../../common/realtime/index.ts";
import type { SidebarApi } from "./api.ts";
import { reportError } from "./errors.ts";
import type { SidebarContext, SidebarState } from "./types.ts";

export function favoriteFromState(state: SidebarState, pageId: PageId): FavoriteItem | null {
  const page = state.pages[pageId];
  if (page === undefined) return null;
  return {
    pageId: page.id,
    title: page.title,
    icon: page.icon,
    teamId: page.teamId,
    parentType: page.parentType,
    collectionId: null,
    position: "z",
    createdAt: new Date().toISOString(),
  };
}

export function reorderFavoriteList(
  items: readonly FavoriteItem[],
  pageId: PageId,
  afterPageId: PageId | null,
): readonly FavoriteItem[] {
  const moving = items.find((item) => item.pageId === pageId);
  if (moving === undefined || pageId === afterPageId) return items;
  const rest = items.filter((item) => item.pageId !== pageId);
  if (afterPageId === null) return [moving, ...rest];
  const idx = rest.findIndex((item) => item.pageId === afterPageId);
  if (idx === -1) return [...rest, moving];
  return [...rest.slice(0, idx + 1), moving, ...rest.slice(idx + 1)];
}

export function syncFavoritesWithEvent(favorites: readonly FavoriteItem[], event: SocketEvent): readonly FavoriteItem[] {
  if (favorites.length === 0) return favorites;
  if (event.event === "page.updated") {
    const { title, icon } = event.changed;
    if (title === undefined && icon === undefined) return favorites;
    return favorites.map((item) =>
      item.pageId === event.pageId
        ? { ...item, ...(title === undefined ? {} : { title }), ...(icon === undefined ? {} : { icon }) }
        : item,
    );
  }
  if (event.event === "page.trashed" || event.event === "page.left" || event.event === "page.deleted") {
    const removed = new Set<PageId>(event.pageIds);
    const next = favorites.filter((item) => !removed.has(item.pageId));
    return next.length === favorites.length ? favorites : next;
  }
  return favorites;
}

export async function fetchFavorites(api: SidebarApi, ctx: SidebarContext): Promise<readonly FavoriteItem[]> {
  if (api.favorites === undefined) return [];
  try {
    const res = await api.favorites(ctx);
    return res.items;
  } catch {
    return [];
  }
}

export interface FavoriteEnv {
  api: SidebarApi;
  ctx(): SidebarContext | null;
  state(): SidebarState;
  newId(): string;
  patch(patch: Partial<SidebarState>): void;
}

export async function runAddFavorite(env: FavoriteEnv, pageId: PageId): Promise<void> {
  const ctx = env.ctx();
  if (ctx === null || env.api.addFavorite === undefined) return;
  const prev = env.state().favorites;
  if (prev.some((f) => f.pageId === pageId)) return;
  const optimistic = favoriteFromState(env.state(), pageId);
  if (optimistic !== null) env.patch({ favorites: [...prev, optimistic] });
  try {
    const res = await env.api.addFavorite({ ctx, pageId, clientMutationId: env.newId() });
    env.patch({ favorites: [...prev.filter((f) => f.pageId !== pageId), res.item] });
  } catch (err) {
    env.patch({ favorites: prev });
    reportError(err);
  }
}

export async function runRemoveFavorite(env: FavoriteEnv, pageId: PageId): Promise<void> {
  const ctx = env.ctx();
  if (ctx === null || env.api.removeFavorite === undefined) return;
  const prev = env.state().favorites;
  env.patch({ favorites: prev.filter((f) => f.pageId !== pageId) });
  try {
    await env.api.removeFavorite({ ctx, pageId, clientMutationId: env.newId() });
  } catch (err) {
    env.patch({ favorites: prev });
    reportError(err);
  }
}

export async function runReorderFavorite(env: FavoriteEnv, pageId: PageId, afterPageId: PageId | null): Promise<void> {
  const ctx = env.ctx();
  if (ctx === null || env.api.reorderFavorite === undefined || pageId === afterPageId) return;
  const prev = env.state().favorites;
  env.patch({ favorites: reorderFavoriteList(prev, pageId, afterPageId) });
  try {
    await env.api.reorderFavorite({ ctx, pageId, afterPageId, clientMutationId: env.newId() });
  } catch (err) {
    env.patch({ favorites: prev });
    reportError(err);
  }
}
