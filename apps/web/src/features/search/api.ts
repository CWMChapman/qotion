import {
  SearchResponse,
  type SearchQuery,
  type WorkspaceId,
} from "@tn/core/contracts";
import { api } from "../../common/api/index.ts";

export interface SearchRequest {
  workspaceId: WorkspaceId;
  account: number;
  query: SearchQuery;
}

export interface SearchApi {
  search(req: SearchRequest): Promise<SearchResponse>;
}

function appendParam(params: URLSearchParams, key: string, value: string | number | boolean | undefined): void {
  if (value === undefined) return;
  params.set(key, String(value));
}

export function buildSearchQueryString(query: SearchQuery): string {
  const params = new URLSearchParams();
  params.set("q", query.q);
  appendParam(params, "titleOnly", query.titleOnly ? true : undefined);
  appendParam(params, "teamId", query.teamId);
  appendParam(params, "createdBy", query.createdBy);
  appendParam(params, "editedFrom", query.editedFrom);
  appendParam(params, "editedTo", query.editedTo);
  appendParam(params, "kind", query.kind);
  appendParam(params, "sort", query.sort);
  appendParam(params, "scope", query.scope);
  appendParam(params, "cursor", query.cursor);
  appendParam(params, "limit", query.limit);
  return params.toString();
}

export const searchApi: SearchApi = {
  search({ workspaceId, account, query }) {
    const qs = buildSearchQueryString(query);
    return api().client.get(`/api/v1/workspaces/${workspaceId}/search?${qs}`, SearchResponse, { account });
  },
};
