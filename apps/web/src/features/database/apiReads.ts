// The read half of the database API: GETs through the api client, no gateway involved.
import { CollectionBundle, type CollectionId, ListCollectionsResponse, type Row, type RowId, RowsPage, type ViewId } from "@tn/core/contracts";
import { rememberRelated } from "./relatedRefs.ts";
import type { ApiHandle, ApiScope } from "./apiTypes.ts";

export const base = (scope: ApiScope): string => `/api/v1/workspaces/${scope.workspaceId}`;

/** The cap the server applies to a view's rows; the loader stops here. */
export const ROWS_CAP = 5_000;
const ROWS_PAGE_LIMIT = 1_000;
const ROWS_ID_CHUNK = 100;

export interface FetchedRows {
  rows: Row[];
  truncated: boolean;
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export interface Reads {
  fetchBundle(scope: ApiScope, id: CollectionId, opts?: { viewId?: ViewId }): Promise<CollectionBundle>;
  fetchAllRows(scope: ApiScope, id: CollectionId): Promise<FetchedRows>;
  fetchRows(scope: ApiScope, id: CollectionId, ids: readonly RowId[]): Promise<Row[]>;
  /** One row even when it is in Trash (its page still shows its values). */
  fetchTrashedRow(scope: ApiScope, id: CollectionId, rowId: RowId): Promise<Row[]>;
  listCollections(scope: ApiScope, q?: { q?: string; limit?: number }): Promise<ListCollectionsResponse>;
}

export function readsOf(handle: () => ApiHandle): Reads {
  const get = <T>(scope: ApiScope, path: string, schema: { parse(data: unknown): T }): Promise<T> =>
    handle().client.get(path, schema, { account: scope.account, userId: scope.userId });
  const rowsPage = async (scope: ApiScope, path: string): Promise<RowsPage> => {
    const page = await get(scope, path, RowsPage);
    rememberRelated(page.related);
    return page;
  };
  return {
    fetchBundle(scope, id, opts) {
      const qs = opts?.viewId === undefined ? "" : `?viewId=${opts.viewId}`;
      return get(scope, `${base(scope)}/collections/${id}${qs}`, CollectionBundle);
    },

    // Follows nextCursor until it is null or the cap; a page that makes no progress ends the loop.
    async fetchAllRows(scope, id) {
      const rows: Row[] = [];
      let cursor: string | null = null;
      let truncated = false;
      for (;;) {
        const params = new URLSearchParams({ limit: String(ROWS_PAGE_LIMIT) });
        if (cursor !== null) params.set("cursor", cursor);
        const page = await rowsPage(scope, `${base(scope)}/collections/${id}/rows?${params.toString()}`);
        rows.push(...page.rows);
        truncated = truncated || page.truncated;
        if (page.nextCursor === null || page.nextCursor === cursor || page.rows.length === 0) break;
        if (rows.length >= ROWS_CAP) {
          truncated = true;
          break;
        }
        cursor = page.nextCursor;
      }
      return { rows: rows.slice(0, ROWS_CAP), truncated };
    },

    async fetchRows(scope, id, ids) {
      const out: Row[] = [];
      for (const part of chunk(ids, ROWS_ID_CHUNK)) {
        const params = new URLSearchParams({ ids: part.join(",") });
        const page = await rowsPage(scope, `${base(scope)}/collections/${id}/rows?${params.toString()}`);
        out.push(...page.rows);
      }
      return out;
    },

    async fetchTrashedRow(scope, id, rowId) {
      const params = new URLSearchParams({ ids: rowId, includeTrashed: "true" });
      return (await rowsPage(scope, `${base(scope)}/collections/${id}/rows?${params.toString()}`)).rows;
    },

    listCollections(scope, q) {
      const params = new URLSearchParams();
      if (q?.q !== undefined && q.q !== "") params.set("q", q.q);
      if (q?.limit !== undefined) params.set("limit", String(q.limit));
      const qs = params.toString();
      return get(scope, `${base(scope)}/collections${qs === "" ? "" : `?${qs}`}`, ListCollectionsResponse);
    },
  };
}

