import {
  CollectionId,
  CreateViewBody,
  DeleteViewBody,
  DeleteViewResponse,
  EmptyBody,
  IfMatchHeaders,
  MoveViewBody,
  PutViewBody,
  ViewId,
  ViewResponse,
  WorkspaceParams,
} from "@tn/core/contracts";
import { routeSchema } from "../../../http/route-doc.ts";
import { DB_WRITE_ROUTE_ERRORS } from "../schema/route-errors.ts";

const WORKSPACE_ID = "01950000-0000-7000-8000-000000000010";
const COLLECTION_ID = "01950000-0000-7000-8000-000000000050";
const TITLE_PROPERTY_ID = "01950000-0000-7000-8000-000000000060";
const VIEW_ID = "01950000-0000-7000-8000-000000000080";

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
  description: "Path parameters of a collection inside a workspace",
  examples: [{ workspaceId: WORKSPACE_ID, id: COLLECTION_ID }],
});

const WorkspaceViewParams = WorkspaceParams.extend({ id: ViewId }).meta({
  description: "Path parameters of a view inside a workspace",
  examples: [{ workspaceId: WORKSPACE_ID, id: VIEW_ID }],
});

export const viewRouteSchemas = {
  createView: routeSchema({
    operationId: "createView",
    summary: "Create a database view",
    description:
      "Adds an own view (hostPageId null) or a linked view (hostPageId set) to a collection, positioned after a sibling (null = first). " +
      "Own views require page.update on the database; linked views require page.read on the database and page.update on the host page.",
    tags: ["databases"],
    auth: "session",
    params: WorkspaceCollectionParams,
    body: CreateViewBody,
    response: {
      status: 201,
      schema: ViewResponse,
      description: "The created view",
      example: { view: VIEW_EXAMPLE },
    },
    errors: [...DB_WRITE_ROUTE_ERRORS, "VALIDATION_FAILED"],
  }),
  putView: routeSchema({
    operationId: "putView",
    summary: "Replace a view's configuration",
    description:
      "Replaces the view's whole configuration document. Requires If-Match with the current version (returns 409 STALE_VERSION when stale), and config.id must equal the view id.",
    tags: ["databases"],
    auth: "session",
    method: "PUT",
    params: WorkspaceViewParams,
    headers: IfMatchHeaders,
    body: PutViewBody,
    response: {
      status: 200,
      schema: ViewResponse,
      description: "The updated view",
      example: { view: { ...VIEW_EXAMPLE, version: 2 } },
    },
    errors: [...DB_WRITE_ROUTE_ERRORS, "VALIDATION_FAILED", "STALE_VERSION"],
  }),
  moveView: routeSchema({
    operationId: "moveView",
    summary: "Reorder a view among its siblings",
    description: "Moves a view after a sibling view in the same host scope (null = first).",
    tags: ["databases"],
    auth: "session",
    params: WorkspaceViewParams,
    body: MoveViewBody,
    response: {
      status: 200,
      schema: ViewResponse,
      description: "The moved view",
      example: { view: { ...VIEW_EXAMPLE, version: 2 } },
    },
    errors: [...DB_WRITE_ROUTE_ERRORS, "VALIDATION_FAILED"],
  }),
  deleteView: routeSchema({
    operationId: "deleteView",
    summary: "Delete a view",
    description: "Deletes an own view (unless it is the collection's last own view) or a linked view.",
    tags: ["databases"],
    auth: "session",
    params: WorkspaceViewParams,
    body: DeleteViewBody,
    response: {
      status: 200,
      schema: DeleteViewResponse,
      description: "The deleted view id",
      example: { viewId: VIEW_ID },
    },
    errors: [...DB_WRITE_ROUTE_ERRORS, "VALIDATION_FAILED"],
  }),
  duplicateView: routeSchema({
    operationId: "duplicateView",
    summary: "Duplicate a view",
    description: "Creates a copy of the view named '<name> (copy)' right after the original among its siblings.",
    tags: ["databases"],
    auth: "session",
    params: WorkspaceViewParams,
    body: EmptyBody,
    response: {
      status: 201,
      schema: ViewResponse,
      description: "The duplicated view",
      example: { view: { ...VIEW_EXAMPLE, config: { ...VIEW_EXAMPLE.config, name: `${VIEW_EXAMPLE.config.name} (copy)` } } },
    },
    errors: [...DB_WRITE_ROUTE_ERRORS, "VALIDATION_FAILED"],
  }),
};
