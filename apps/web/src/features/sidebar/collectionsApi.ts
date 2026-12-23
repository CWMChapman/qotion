// The database reads behind the sidebar's table icons and view rows.
import { CollectionBundle, ListCollectionsResponse, type PageId } from "@tn/core/contracts";
import { api } from "../../common/api/index.ts";
import type { SidebarContext } from "./types.ts";

export interface CollectionsApi {
  collections?(ctx: SidebarContext): Promise<ListCollectionsResponse>;
  collectionBundle?(ctx: SidebarContext, collectionId: PageId): Promise<CollectionBundle>;
}

export const collectionsApi: Required<CollectionsApi> = {
  collections: ({ workspaceId, account }) =>
    api().client.get(`/api/v1/workspaces/${workspaceId}/collections?limit=50`, ListCollectionsResponse, { account }),

  collectionBundle: ({ workspaceId, account }, collectionId) =>
    api().client.get(`/api/v1/workspaces/${workspaceId}/collections/${collectionId}`, CollectionBundle, { account }),
};
