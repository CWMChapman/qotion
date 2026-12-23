import {
  type CreatePageInput,
  type CreateTeamRequest,
  DeleteFavoriteResponse,
  DuplicatePageResponse,
  FavoriteList,
  FavoriteResponse,
  MovePageResponse,
  type PageId,
  PageResponse,
  PageTree,
  RestorePageResponse,
  type TeamId,
  TeamResponse,
  TrashPageResponse,
} from "@tn/core/contracts";
import { api, requireOnline, type ResponseSchema } from "../../common/api/index.ts";
import { collectionsApi, type CollectionsApi } from "./collectionsApi.ts";
import type { MoveTarget, SidebarContext } from "./types.ts";

export interface CreatePageRequest {
  ctx: SidebarContext;
  input: CreatePageInput;
  clientMutationId: string;
}

export interface RenamePageRequest {
  ctx: SidebarContext;
  pageId: PageId;
  title: string;
  clientMutationId: string;
}

export interface MovePageRequest {
  ctx: SidebarContext;
  pageId: PageId;
  input: MoveTarget;
  clientMutationId: string;
}

export interface TrashPageRequest {
  ctx: SidebarContext;
  pageId: PageId;
  clientMutationId: string;
}

export interface CreateTeamSidebarRequest {
  ctx: SidebarContext;
  input: CreateTeamRequest;
  clientMutationId: string;
}

export interface DuplicatePageRequest {
  ctx: SidebarContext;
  pageId: PageId;
  includeChildren?: boolean;
  clientMutationId: string;
}

export interface RestorePageRequest {
  ctx: SidebarContext;
  pageId: PageId;
  clientMutationId: string;
}

export interface FavoriteMutateRequest {
  ctx: SidebarContext;
  pageId: PageId;
  clientMutationId: string;
}

export interface ReorderFavoriteRequest {
  ctx: SidebarContext;
  pageId: PageId;
  afterPageId: PageId | null;
  clientMutationId: string;
}

/** The REST calls the tree makes; tests inject a fake through SidebarStoreOptions.api. */
export interface SidebarApi extends CollectionsApi {
  tree(ctx: SidebarContext): Promise<PageTree>;
  create(req: CreatePageRequest): Promise<PageResponse>;
  rename(req: RenamePageRequest): Promise<PageResponse>;
  move(req: MovePageRequest): Promise<MovePageResponse>;
  trash(req: TrashPageRequest): Promise<TrashPageResponse>;
  restore?(req: RestorePageRequest): Promise<RestorePageResponse>;
  duplicate?(req: DuplicatePageRequest): Promise<DuplicatePageResponse>;
  favorites?(ctx: SidebarContext): Promise<FavoriteList>;
  addFavorite?(req: FavoriteMutateRequest): Promise<FavoriteResponse>;
  removeFavorite?(req: FavoriteMutateRequest): Promise<DeleteFavoriteResponse>;
  reorderFavorite?(req: ReorderFavoriteRequest): Promise<FavoriteResponse>;
  createTeam?(req: CreateTeamSidebarRequest): Promise<TeamResponse>;
  leaveTeam?(req: { ctx: SidebarContext; teamId: TeamId }): Promise<void>;
}

function pagePath(ctx: SidebarContext, pageId: PageId): string {
  return `/api/v1/workspaces/${ctx.workspaceId}/pages/${pageId}`;
}

/** For routes that answer 204. */
const EmptyResponse: ResponseSchema<void> = {
  parse: () => undefined,
};

export const sidebarApi: SidebarApi = {
  tree: ({ workspaceId, account }) =>
    api().client.get(`/api/v1/workspaces/${workspaceId}/pages/tree`, PageTree, { account }),

  create: ({ ctx, input, clientMutationId }) =>
    requireOnline(
      api().gateway.mutate(
        {
          kind: "page.create",
          method: "POST",
          path: `/api/v1/workspaces/${ctx.workspaceId}/pages`,
          body: input,
          account: ctx.account,
          userId: ctx.userId,
          workspaceId: ctx.workspaceId,
          clientMutationId,
        },
        PageResponse,
      ),
    ),

  rename: ({ ctx, pageId, title, clientMutationId }) =>
    requireOnline(
      api().gateway.mutate(
        {
          kind: "page.patch",
          method: "PATCH",
          path: pagePath(ctx, pageId),
          body: { title },
          account: ctx.account,
          userId: ctx.userId,
          workspaceId: ctx.workspaceId,
          clientMutationId,
        },
        PageResponse,
      ),
    ),

  move: ({ ctx, pageId, input, clientMutationId }) =>
    requireOnline(
      api().gateway.mutate(
        {
          kind: "page.move",
          method: "POST",
          path: `${pagePath(ctx, pageId)}/move`,
          body: input,
          account: ctx.account,
          userId: ctx.userId,
          workspaceId: ctx.workspaceId,
          clientMutationId,
        },
        MovePageResponse,
      ),
    ),

  trash: ({ ctx, pageId, clientMutationId }) =>
    requireOnline(
      api().gateway.mutate(
        {
          kind: "page.trash",
          method: "POST",
          path: `${pagePath(ctx, pageId)}/trash`,
          body: {},
          account: ctx.account,
          userId: ctx.userId,
          workspaceId: ctx.workspaceId,
          clientMutationId,
        },
        TrashPageResponse,
      ),
    ),

  createTeam: ({ ctx, input, clientMutationId }) =>
    requireOnline(
      api().gateway.mutate(
        {
          kind: "team.create",
          method: "POST",
          path: `/api/v1/workspaces/${ctx.workspaceId}/teams`,
          body: input,
          account: ctx.account,
          userId: ctx.userId,
          workspaceId: ctx.workspaceId,
          clientMutationId,
        },
        TeamResponse,
      ),
    ),

  leaveTeam: ({ ctx, teamId }) =>
    api().client.send(
      "DELETE",
      `/api/v1/workspaces/${ctx.workspaceId}/teams/${teamId}/members/${ctx.userId}`,
      undefined,
      EmptyResponse,
      { account: ctx.account, userId: ctx.userId },
    ),

  ...collectionsApi,

  restore: ({ ctx, pageId, clientMutationId }) =>
    requireOnline(
      api().gateway.mutate(
        {
          kind: "page.restore",
          method: "POST",
          path: `${pagePath(ctx, pageId)}/restore`,
          body: {},
          account: ctx.account,
          userId: ctx.userId,
          workspaceId: ctx.workspaceId,
          clientMutationId,
        },
        RestorePageResponse,
      ),
    ),

  duplicate: ({ ctx, pageId, includeChildren = true, clientMutationId }) =>
    requireOnline(
      api().gateway.mutate(
        {
          kind: "page.duplicate",
          method: "POST",
          path: `${pagePath(ctx, pageId)}/duplicate`,
          body: { includeChildren },
          account: ctx.account,
          userId: ctx.userId,
          workspaceId: ctx.workspaceId,
          clientMutationId,
        },
        DuplicatePageResponse,
      ),
    ),

  favorites: ({ workspaceId, account }) =>
    api().client.get(`/api/v1/workspaces/${workspaceId}/favorites`, FavoriteList, { account }),

  addFavorite: ({ ctx, pageId, clientMutationId }) =>
    requireOnline(
      api().gateway.mutate(
        {
          kind: "favorite.add",
          method: "PUT",
          path: `/api/v1/workspaces/${ctx.workspaceId}/favorites/${pageId}`,
          body: {},
          account: ctx.account,
          userId: ctx.userId,
          workspaceId: ctx.workspaceId,
          clientMutationId,
        },
        FavoriteResponse,
      ),
    ),

  removeFavorite: ({ ctx, pageId, clientMutationId }) =>
    requireOnline(
      api().gateway.mutate(
        {
          kind: "favorite.remove",
          method: "DELETE",
          path: `/api/v1/workspaces/${ctx.workspaceId}/favorites/${pageId}`,
          body: {},
          account: ctx.account,
          userId: ctx.userId,
          workspaceId: ctx.workspaceId,
          clientMutationId,
        },
        DeleteFavoriteResponse,
      ),
    ),

  reorderFavorite: ({ ctx, pageId, afterPageId, clientMutationId }) =>
    requireOnline(
      api().gateway.mutate(
        {
          kind: "favorite.reorder",
          method: "PATCH",
          path: `/api/v1/workspaces/${ctx.workspaceId}/favorites/reorder`,
          body: { pageId, afterPageId },
          account: ctx.account,
          userId: ctx.userId,
          workspaceId: ctx.workspaceId,
          clientMutationId,
        },
        FavoriteResponse,
      ),
    ),
};
