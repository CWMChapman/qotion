import {
  CollectionId,
  CreateRowBody,
  CreateRowResponse,
  IfMatchHeaders,
  PatchRowBody,
  PatchRowResponse,
  ROWS_IDS_MAX,
  ROWS_LIMIT_DEFAULT,
  ROWS_LIMIT_MAX,
  ROW_REFS_LIMIT_DEFAULT,
  ROW_REFS_LIMIT_MAX,
  RowId,
  RowRefsResponse,
  RowsPage,
  WorkspaceParams,
} from "@tn/core/contracts";
import { z } from "zod";
import { routeSchema } from "../../../http/route-doc.ts";
import { DB_ROUTE_ERRORS, DB_WRITE_ROUTE_ERRORS } from "../schema/route-errors.ts";

const WORKSPACE_ID = "01950000-0000-7000-8000-000000000010";
const COLLECTION_ID = "01950000-0000-7000-8000-000000000050";
const ROW_ID = "01950000-0000-7000-8000-000000000031";
const TITLE_PROPERTY_ID = "01950000-0000-7000-8000-000000000060";
const STATUS_PROPERTY_ID = "01950000-0000-7000-8000-000000000061";
const DONE_OPTION_ID = "01950000-0000-7000-8000-000000000071";
const USER_ID = "01950000-0000-7000-8000-000000000001";
const AT = "2026-12-09T11:00:00.000Z";

const ROW_EXAMPLE = {
  id: ROW_ID,
  collectionId: COLLECTION_ID,
  title: "Write the spec",
  props: {
    [TITLE_PROPERTY_ID]: [{ text: "Write the spec" }],
    [STATUS_PROPERTY_ID]: DONE_OPTION_ID,
  },
  position: "a0",
  version: 1,
  createdAt: AT,
  createdBy: USER_ID,
  updatedAt: AT,
  updatedBy: USER_ID,
};

const WorkspaceCollectionParams = WorkspaceParams.extend({ id: CollectionId }).meta({
  description: "Path parameters of a database's rows inside a workspace",
  examples: [{ workspaceId: WORKSPACE_ID, id: COLLECTION_ID }],
});

const WorkspaceRowParams = WorkspaceParams.extend({ id: RowId }).meta({
  description: "Path parameters of a database row inside a workspace",
  examples: [{ workspaceId: WORKSPACE_ID, id: ROW_ID }],
});

// Inlined like the other modules' query schemas: a parameter schema carrying a registry id is emitted as a
// `$ref`, which @fastify/swagger cannot resolve when it flattens request parameters.
const RowsQueryInline = z
  .object({
    cursor: z.string().min(1).max(512).optional(),
    limit: z.coerce.number().int().min(1).max(ROWS_LIMIT_MAX).default(ROWS_LIMIT_DEFAULT),
    ids: z
      .preprocess(
        (raw) => (typeof raw === "string" ? raw.split(",") : raw),
        z.array(RowId).max(ROWS_IDS_MAX),
      )
      .optional(),
    includeTrashed: z.enum(["true", "false"]).optional(),
  })
  .meta({
    description: "Rows of a database: opaque cursor, page size (1-1000, default 500) or a subset by ids (at most 100)",
    examples: [{ limit: 500 }],
  });

const RowRefsQueryInline = z
  .object({ q: z.string().max(200).optional(), limit: z.coerce.number().int().min(1).max(ROW_REFS_LIMIT_MAX).default(ROW_REFS_LIMIT_DEFAULT) })
  .meta({ description: "Title search of a database's rows", examples: [{ q: "spec", limit: 20 }] });

export const rowRouteSchemas = {
  rowRefs: routeSchema({
    operationId: "searchRowRefs",
    summary: "Search a database's rows by title",
    description: "Rows to link from a relation property: a case-insensitive title match (empty gives the first rows), in manual order, at most 50. A trashed or unreadable database answers 404.",
    tags: ["databases"],
    auth: "session",
    params: WorkspaceCollectionParams,
    querystring: RowRefsQueryInline,
    response: {
      status: 200,
      schema: RowRefsResponse,
      description: "Matching rows",
      example: { refs: [{ id: ROW_ID, collectionId: COLLECTION_ID, title: "Write the spec" }] },
    },
    errors: [...DB_ROUTE_ERRORS],
  }),
  listRows: routeSchema({
    operationId: "listRows",
    summary: "List database rows",
    description:
      "Returns live rows of a database in position order, at most 1,000 per page and 4 MiB serialized, with an opaque " +
      "cursor. Pass ids (at most 100) to refetch a subset (with includeTrashed=true, rows in Trash too). A trashed or unreadable database answers 404.",
    tags: ["databases"],
    auth: "session",
    params: WorkspaceCollectionParams,
    querystring: RowsQueryInline,
    response: {
      status: 200,
      schema: RowsPage,
      description: "One page of rows",
      example: { rows: [ROW_EXAMPLE], nextCursor: null, truncated: false },
    },
    errors: [...DB_ROUTE_ERRORS],
  }),
  createRow: routeSchema({
    operationId: "createRow",
    summary: "Create a database row",
    description:
      "Creates a row in a database after a sibling (afterRowId null = first, omitted = last) with optional initial " +
      "values validated against the property types. Requires page.create on the database page.",
    tags: ["databases"],
    auth: "session",
    params: WorkspaceCollectionParams,
    body: CreateRowBody,
    response: {
      status: 201,
      schema: CreateRowResponse,
      description: "The created row",
      example: { row: ROW_EXAMPLE },
    },
    errors: [...DB_WRITE_ROUTE_ERRORS, "VALIDATION_FAILED"],
  }),
  patchRow: routeSchema({
    operationId: "patchRow",
    summary: "Patch database row values or move a row",
    description:
      "Field-level patch of a row's property values; a null value clears the property. Pass If-Match with the row " +
      "version the client last saw to learn which properties a newer value from another editor replaced (overwrote). " +
      "A stale If-Match is never a conflict: the write lands field by field. `move` places the row in the database's " +
      "manual order; a move without values leaves updatedAt/updatedBy unchanged. A database template cannot be moved (INVALID_PARENT).",
    tags: ["databases"],
    auth: "session",
    method: "PATCH",
    params: WorkspaceRowParams,
    headers: IfMatchHeaders,
    body: PatchRowBody,
    response: {
      status: 200,
      schema: PatchRowResponse,
      description: "The patched row, its new version and the properties whose newer value it replaced",
      example: { row: ROW_EXAMPLE, version: 2, overwrote: [] },
    },
    errors: [...DB_WRITE_ROUTE_ERRORS, "VALIDATION_FAILED", "INVALID_PARENT"],
  }),
};
