// The relation picker's search, kept out of api.ts. Results also fill the related-page cache.
import { type CollectionId, PageDetail, PageId, type RelatedRef, RowRefsResponse } from "@tn/core/contracts";
import { ApiError, api } from "../../common/api/index.ts";
import { rememberRelated } from "./relatedRefs.ts";
import { databaseStore } from "./store.ts";

export async function fetchRowRefs(collectionId: CollectionId, q: string, limit = 20): Promise<RelatedRef[]> {
  const scope = databaseStore.getState().scope;
  const account = scope === null ? null : api().accounts.indexFor(scope.userId);
  if (scope === null || account === null) return [];
  const params = new URLSearchParams({ limit: String(limit), ...(q === "" ? {} : { q }) });
  const path = `/api/v1/workspaces/${scope.workspaceId}/collections/${collectionId}/row-refs?${params.toString()}`;
  const { refs } = await api().client.get(path, RowRefsResponse, { account, userId: scope.userId });
  rememberRelated(refs);
  return refs;
}

/** The viewer may not see it (the server does not tell "no access" from "does not exist"). */
export const isNoAccess = (e: unknown): boolean => e instanceof ApiError && (e.status === 404 || e.status === 403);

export type TargetState = { kind: "live"; title: string } | { kind: "trashed" } | { kind: "no_access" } | { kind: "unknown" };

/** What became of a relation's database that the capped database list does not name. */
export async function fetchTargetState(collectionId: CollectionId): Promise<TargetState> {
  const scope = databaseStore.getState().scope;
  const account = scope === null ? null : api().accounts.indexFor(scope.userId);
  if (scope === null || account === null) return { kind: "unknown" };
  try {
    const path = `/api/v1/workspaces/${scope.workspaceId}/pages/${PageId.parse(collectionId)}`;
    const { page } = await api().client.get(path, PageDetail, { account, userId: scope.userId });
    return page.trashedAt === null ? { kind: "live", title: page.title } : { kind: "trashed" };
  } catch (error) {
    return { kind: isNoAccess(error) ? "no_access" : "unknown" };
  }
}
