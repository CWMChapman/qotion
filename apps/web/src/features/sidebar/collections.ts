import {
  PageId,
  parseViewConfig,
  type CreateTeamRequest,
  type ListCollectionsResponse,
  type TeamRef,
} from "@tn/core/contracts";
import type { SocketEvent } from "../../common/realtime/index.ts";
import type { SidebarApi } from "./api.ts";
import { errorMessage } from "./errors.ts";
import type { PendingMap, SidebarContext, SidebarState, SidebarViewRef } from "./types.ts";

export function toDatabaseIds(res: ListCollectionsResponse): Record<PageId, true> {
  const out: Record<PageId, true> = {};
  for (const item of res.items) {
    if (!item.isInline) out[PageId.parse(item.id)] = true;
  }
  return out;
}

/** Inline databases keep their page behaviour in the tree; they only take the table icon. */
export function toInlineDatabaseIds(res: ListCollectionsResponse): Record<PageId, true> {
  const out: Record<PageId, true> = {};
  for (const item of res.items) {
    if (item.isInline) out[PageId.parse(item.id)] = true;
  }
  return out;
}

/** A page this client has not heard of may be a database; our own "+" only makes plain pages. */
export function mayBeNewDatabase(state: SidebarState, pending: PendingMap, event: SocketEvent): boolean {
  if (event.event !== "page.created") return false;
  if (state.databaseIds[event.pageId] === true || state.inlineDatabaseIds?.[event.pageId] === true) return false;
  return pending.get(event.clientMutationId ?? "")?.kind !== "create";
}

export async function fetchDatabaseIds(
  api: SidebarApi,
  ctx: SidebarContext,
): Promise<Required<Pick<SidebarState, "databaseIds" | "inlineDatabaseIds">> | null> {
  const res = await api.collections?.(ctx).catch(() => null);
  if (res === null || res === undefined) return null;
  return { databaseIds: toDatabaseIds(res), inlineDatabaseIds: toInlineDatabaseIds(res) };
}

export async function fetchCollectionViews(params: {
  api: SidebarApi;
  ctx: SidebarContext | null;
  pageId: PageId;
}): Promise<SidebarViewRef[] | null> {
  const { api, ctx, pageId } = params;
  if (ctx === null || api.collectionBundle === undefined) return null;
  const bundle = await api.collectionBundle(ctx, pageId);
  return bundle.views
    .map((v) => {
      const cfg = parseViewConfig(v.config);
      return { id: cfg.id, name: cfg.name, type: cfg.type, position: v.position };
    })
    .sort((a, b) => (a.position !== b.position ? (a.position < b.position ? -1 : 1) : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export async function createSidebarTeam(params: {
  api: SidebarApi;
  ctx: SidebarContext | null;
  teams: readonly TeamRef[];
  input: CreateTeamRequest;
  clientMutationId: string;
}): Promise<{ team: TeamRef; teams: readonly TeamRef[] } | { error: string } | null> {
  const { api, ctx, teams, input, clientMutationId } = params;
  if (ctx === null || api.createTeam === undefined) return null;
  try {
    const res = await api.createTeam({ ctx, input, clientMutationId });
    const team: TeamRef = { id: res.team.id, name: res.team.name, visibility: res.team.visibility, kind: res.team.kind };
    const exists = teams.some((t) => t.id === team.id);
    return { team, teams: exists ? teams : [...teams, team] };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export function withLoadedViews(
  state: SidebarState,
  pageId: PageId,
  views: readonly SidebarViewRef[],
): Readonly<Record<PageId, readonly SidebarViewRef[]>> {
  return { ...state.viewsByPage, [pageId]: views };
}
