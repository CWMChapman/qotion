import {
  DeletePageResponse,
  type PageId,
  RestorePageResponse,
  SearchResponse,
  TrashList,
  type UserId,
  type WorkspaceId,
} from "@tn/core/contracts";
import { api, requireOnline } from "../../common/api/index.ts";

export interface TrashListRequest {
  workspaceId: WorkspaceId;
  account: number;
  cursor?: string;
}

export interface TrashSearchRequest {
  workspaceId: WorkspaceId;
  account: number;
  query: string;
  cursor?: string;
}

export interface TrashMutateRequest {
  workspaceId: WorkspaceId;
  account: number;
  userId: UserId;
  pageId: PageId;
}

export interface TrashApi {
  listTrash(req: TrashListRequest): Promise<TrashList>;
  searchTrash(req: TrashSearchRequest): Promise<SearchResponse>;
  restore(req: TrashMutateRequest): Promise<RestorePageResponse>;
  deleteForever(req: TrashMutateRequest): Promise<DeletePageResponse>;
}

function trashListPath(workspaceId: WorkspaceId, cursor: string | undefined): string {
  const params = new URLSearchParams();
  if (cursor !== undefined) params.set("cursor", cursor);
  const qs = params.toString();
  return `/api/v1/workspaces/${workspaceId}/trash${qs === "" ? "" : `?${qs}`}`;
}

/** Trash search reuses `searchWorkspace` with `scope=trash`. */
function trashSearchPath(workspaceId: WorkspaceId, query: string, cursor: string | undefined): string {
  const params = new URLSearchParams();
  params.set("q", query);
  params.set("scope", "trash");
  if (cursor !== undefined) params.set("cursor", cursor);
  return `/api/v1/workspaces/${workspaceId}/search?${params.toString()}`;
}

function pagePath(workspaceId: WorkspaceId, pageId: PageId): string {
  return `/api/v1/workspaces/${workspaceId}/pages/${pageId}`;
}

export const trashApi: TrashApi = {
  listTrash: ({ workspaceId, account, cursor }) =>
    api().client.get(trashListPath(workspaceId, cursor), TrashList, { account }),

  searchTrash: ({ workspaceId, account, query, cursor }) =>
    api().client.get(trashSearchPath(workspaceId, query, cursor), SearchResponse, { account }),

  restore: ({ workspaceId, account, userId, pageId }) =>
    requireOnline(
      api().gateway.mutate(
        {
          kind: "page.restore",
          method: "POST",
          path: `${pagePath(workspaceId, pageId)}/restore`,
          body: {},
          account,
          userId,
          workspaceId,
        },
        RestorePageResponse,
      ),
    ),

  deleteForever: ({ workspaceId, account, userId, pageId }) =>
    requireOnline(
      api().gateway.mutate(
        {
          kind: "page.delete_forever",
          method: "DELETE",
          path: pagePath(workspaceId, pageId),
          body: {},
          account,
          userId,
          workspaceId,
        },
        DeletePageResponse,
      ),
    ),
};
