import {
  COLLECTIONS_LIST_LIMIT_DEFAULT,
  COLLECTIONS_LIST_LIMIT_MAX,
  Collection,
  CollectionBundle,
  CollectionId,
  CreateCollectionBody,
  DuplicateCollectionBody,
  ListCollectionsResponse,
  PatchCollectionBody,
  ViewId,
  WorkspaceParams,
} from "@tn/core/contracts";
import { z } from "zod";
import { routeSchema } from "../../../http/route-doc.ts";
import { DB_ROUTE_ERRORS, DB_WRITE_ROUTE_ERRORS } from "../schema/route-errors.ts";

const WORKSPACE_ID = "01950000-0000-7000-8000-000000000010";
const TEAM_ID = "01950000-0000-7000-8000-000000000020";
const COLLECTION_ID = "01950000-0000-7000-8000-000000000050";
const TITLE_PROPERTY_ID = "01950000-0000-7000-8000-000000000060";
const VIEW_ID = "01950000-0000-7000-8000-000000000080";
const AT = "2026-12-09T11:00:00.000Z";

const COLLECTION_EXAMPLE = {
  id: COLLECTION_ID,
  workspaceId: WORKSPACE_ID,
  teamId: TEAM_ID,
  title: "Tasks",
  description: "",
  isInline: false,
  parentPageId: null,
  version: 1,
  createdAt: AT,
  updatedAt: AT,
} as const;

const TITLE_DEF_EXAMPLE = {
  v: 1 as const,
  id: TITLE_PROPERTY_ID,
  name: "Name",
  type: "title" as const,
  config: {},
};

const VIEW_EXAMPLE = {
  collectionId: COLLECTION_ID,
  hostPageId: null,
  config: {
    v: 1 as const,
    id: VIEW_ID,
    name: "Table",
    type: "table" as const,
    visible: [TITLE_PROPERTY_ID],
    widths: {},
    sorts: [],
    quickFilters: [],
  },
  position: "a0",
  version: 1,
};

const WorkspaceCollectionParams = WorkspaceParams.extend({ id: CollectionId }).meta({
  description: "Path parameters of a database inside a workspace",
  examples: [{ workspaceId: WORKSPACE_ID, id: COLLECTION_ID }],
});

const GetCollectionQueryInline = z.object({ viewId: ViewId.optional() }).meta({
  description: "Without `viewId` the bundle holds the database's own views; with a view id it holds that view's sibling views",
  examples: [{ viewId: VIEW_ID }],
});

const ListCollectionsQueryInline = z
  .object({
    q: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(COLLECTIONS_LIST_LIMIT_MAX).default(COLLECTIONS_LIST_LIMIT_DEFAULT),
  })
  .meta({
    description: "Find databases the caller can read by title (at most 200 characters), 1-50 results (default 20)",
    examples: [{ q: "tasks", limit: 20 }],
  });

const BUNDLE_EXAMPLE = {
  collection: COLLECTION_EXAMPLE,
  properties: [{ collectionId: COLLECTION_ID, def: TITLE_DEF_EXAMPLE, position: "a0", version: 1 }],
  views: [VIEW_EXAMPLE],
};

export const collectionRouteSchemas = {
  createCollection: routeSchema({
    operationId: "createCollection",
    summary: "Create a database",
    description:
      "Creates a full-page or inline database under a team root or page, with an initial Name property and Table view. " +
      "An inline database requires a page parent and is scheduled for orphan cleanup until embedded.",
    tags: ["databases"],
    auth: "session",
    params: WorkspaceParams,
    body: CreateCollectionBody,
    response: {
      status: 201,
      schema: CollectionBundle,
      description: "The created database, its Name property and default Table view",
      example: BUNDLE_EXAMPLE,
    },
    errors: [...DB_WRITE_ROUTE_ERRORS, "INVALID_PARENT"],
  }),
  getCollection: routeSchema({
    operationId: "getCollection",
    summary: "Get a database bundle",
    description:
      "Returns the database, its live properties and either its own views or (when viewId is passed) the sibling views " +
      "of that view. A linked viewId also requires read access on its host page.",
    tags: ["databases"],
    auth: "session",
    params: WorkspaceCollectionParams,
    querystring: GetCollectionQueryInline,
    response: {
      status: 200,
      schema: CollectionBundle,
      description: "The database bundle",
      example: BUNDLE_EXAMPLE,
    },
    errors: [...DB_ROUTE_ERRORS],
  }),
  listCollections: routeSchema({
    operationId: "listCollections",
    summary: "List readable databases",
    description:
      "Lists non-trashed databases in teams the caller can read, optionally filtered by title substring.",
    tags: ["databases"],
    auth: "session",
    params: WorkspaceParams,
    querystring: ListCollectionsQueryInline,
    response: {
      status: 200,
      schema: ListCollectionsResponse,
      description: "Matching readable databases",
      example: { items: [{ id: COLLECTION_ID, title: "Tasks", teamId: TEAM_ID, isInline: false }] },
    },
    errors: [...DB_ROUTE_ERRORS],
  }),
  patchCollection: routeSchema({
    operationId: "patchCollection",
    summary: "Update a database description",
    description: "Updates the database description and/or hides or shows it, and increments the database version.",
    tags: ["databases"],
    auth: "session",
    params: WorkspaceCollectionParams,
    body: PatchCollectionBody,
    response: {
      status: 200,
      schema: Collection,
      description: "The updated database",
      example: COLLECTION_EXAMPLE,
    },
    errors: [...DB_WRITE_ROUTE_ERRORS, "PAGE_TRASHED"],
  }),
  duplicateCollection: routeSchema({
    operationId: "duplicateCollection",
    summary: "Duplicate a database",
    description:
      "Creates a copy of a database (its page, schema properties, own views, and live rows) named '<title> (copy)' right after the original among its siblings.",
    tags: ["databases"],
    auth: "session",
    method: "POST",
    params: WorkspaceCollectionParams,
    body: DuplicateCollectionBody,
    response: {
      status: 201,
      schema: CollectionBundle,
      description: "The duplicated database bundle",
      example: BUNDLE_EXAMPLE,
    },
    errors: [...DB_WRITE_ROUTE_ERRORS, "PAGE_TRASHED", "SUBTREE_TOO_LARGE"],
  }),
};
