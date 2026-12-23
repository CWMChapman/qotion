import { z } from "zod";
import { FileId, PageId, TeamId, UserId } from "../../ids.ts";
import { Instant } from "../../stored/date.ts";
import { WorkspaceParams } from "./workspaces.ts";

const WORKSPACE_ID = "01950000-0000-7000-8000-000000000010";
const PAGE_ID = "01950000-0000-7000-8000-000000000030";
const FILE_ID = "01950000-0000-7000-8000-000000000040";

export const TRASH_PAGE_LIMIT = 50;
export const SEARCH_Q_MAX = 200;

// Parameter schemas are inlined into the OpenAPI spec (a $ref is not resolvable in a parameter position), so
// they carry description and examples but no registry id.
export const PageIdParam = z
  .object({ pageId: PageId })
  .meta({ description: "Path parameter: a page id", examples: [{ pageId: PAGE_ID }] });
export type PageIdParam = z.infer<typeof PageIdParam>;

export const FileIdParam = z
  .object({ fileId: FileId })
  .meta({ description: "Path parameter: a file id", examples: [{ fileId: FILE_ID }] });
export type FileIdParam = z.infer<typeof FileIdParam>;

export const WorkspacePageParams = WorkspaceParams.extend({ pageId: PageId }).meta({
  description: "Path parameters of a page inside a workspace",
  examples: [{ workspaceId: WORKSPACE_ID, pageId: PAGE_ID }],
});
export type WorkspacePageParams = z.infer<typeof WorkspacePageParams>;

export const WorkspaceFileParams = WorkspaceParams.extend({ fileId: FileId }).meta({
  description: "Path parameters of a file inside a workspace",
  examples: [{ workspaceId: WORKSPACE_ID, fileId: FILE_ID }],
});
export type WorkspaceFileParams = z.infer<typeof WorkspaceFileParams>;

const Limit = z.coerce.number().int().min(1).max(TRASH_PAGE_LIMIT);
const Cursor = z.string().min(1).max(512);

export const TrashQuery = z
  .object({ cursor: Cursor.optional(), limit: Limit.optional() })
  .meta({ description: "Query of the trash list: opaque cursor and page size (at most 50)", examples: [{ limit: 20 }] });
export type TrashQuery = z.infer<typeof TrashQuery>;

export const SearchQuery = z
  .object({
    q: z.string().max(SEARCH_Q_MAX),
    titleOnly: z.stringbool().optional(),
    teamId: TeamId.optional(),
    createdBy: UserId.optional(),
    editedFrom: Instant.optional(),
    editedTo: Instant.optional(),
    kind: z.enum(["page", "row", "all"]).optional(),
    sort: z.enum(["relevance", "edited"]).optional(),
    scope: z.enum(["live", "trash"]).optional(),
    cursor: Cursor.optional(),
    limit: Limit.optional(),
  })
  .meta({
    description: "Workspace search query: text (at most 200 characters), filters, sort, scope and paging",
    examples: [{ q: "roadmap", kind: "page", sort: "relevance", limit: 20 }],
  });
export type SearchQuery = z.infer<typeof SearchQuery>;

export const UploadTokenQuery = z
  .object({ token: z.string().min(1).max(512) })
  .meta({ description: "Query of the local upload PUT: the signed upload token", examples: [{ token: "abc" }] });
export type UploadTokenQuery = z.infer<typeof UploadTokenQuery>;
