import {
  CollectionId,
  CreatePropertyBody,
  DeletePropertyBody,
  IfMatchHeaders,
  MovePropertyBody,
  PropertyId,
  PropertyResponse,
  PutPropertyBody,
  PutPropertyResponse,
  WorkspaceParams,
} from "@tn/core/contracts";
import { routeSchema } from "../../../http/route-doc.ts";
import { DB_WRITE_ROUTE_ERRORS } from "../schema/route-errors.ts";

const WORKSPACE_ID = "01950000-0000-7000-8000-000000000010";
const COLLECTION_ID = "01950000-0000-7000-8000-000000000050";
const PROPERTY_ID = "01950000-0000-7000-8000-000000000061";

const PROPERTY_EXAMPLE = {
  collectionId: COLLECTION_ID,
  def: {
    v: 1 as const,
    id: PROPERTY_ID,
    name: "Priority",
    type: "select" as const,
    config: { options: [] },
  },
  position: "a1",
  version: 1,
};

const WorkspaceCollectionParams = WorkspaceParams.extend({ collectionId: CollectionId }).meta({
  description: "Path parameters of a collection inside a workspace",
  examples: [{ workspaceId: WORKSPACE_ID, collectionId: COLLECTION_ID }],
});

const WorkspacePropertyParams = WorkspaceParams.extend({ propertyId: PropertyId }).meta({
  description: "Path parameters of a property inside a workspace",
  examples: [{ workspaceId: WORKSPACE_ID, propertyId: PROPERTY_ID }],
});

export const propertyRouteSchemas = {
  createProperty: routeSchema({
    operationId: "createProperty",
    summary: "Create a database property",
    description:
      "Adds a property to a database collection at the end of its property order. " +
      "Requires page.update on the database page. Refuses title properties and enforces the 200-property limit.",
    tags: ["databases"],
    auth: "session",
    params: WorkspaceCollectionParams,
    body: CreatePropertyBody,
    response: {
      status: 201,
      schema: PropertyResponse,
      description: "The created property",
      example: { property: PROPERTY_EXAMPLE },
    },
    errors: [...DB_WRITE_ROUTE_ERRORS, "PAGE_TRASHED"],
  }),
  putProperty: routeSchema({
    operationId: "putProperty",
    summary: "Replace a database property",
    description:
      "Replaces a property's name, type, and config. Requires If-Match with the property's current version (409 STALE_VERSION when stale). " +
      "Type changes convert up to 5,000 existing row values in-transaction and are throttled to once per 5 seconds.",
    tags: ["databases"],
    auth: "session",
    method: "PUT",
    params: WorkspacePropertyParams,
    headers: IfMatchHeaders,
    body: PutPropertyBody,
    response: {
      status: 200,
      schema: PutPropertyResponse,
      description: "The updated property and converted row count",
      example: { property: PROPERTY_EXAMPLE, convertedRows: 0 },
    },
    errors: [...DB_WRITE_ROUTE_ERRORS, "PAGE_TRASHED", "STALE_VERSION"],
  }),
  moveProperty: routeSchema({
    operationId: "moveProperty",
    summary: "Reorder a database property",
    description:
      "Moves a property after a sibling property of the same database (null = first), changing the order on every page of the database. " +
      "Bumps the property version, so a pending If-Match write of it returns 409 STALE_VERSION. Requires page.update on the database page.",
    tags: ["databases"],
    auth: "session",
    params: WorkspacePropertyParams,
    body: MovePropertyBody,
    response: {
      status: 200,
      schema: PropertyResponse,
      description: "The moved property with its new position",
      example: { property: { ...PROPERTY_EXAMPLE, position: "a0", version: 2 } },
    },
    errors: [...DB_WRITE_ROUTE_ERRORS, "PAGE_TRASHED", "VALIDATION_FAILED"],
  }),
  deleteProperty: routeSchema({
    operationId: "deleteProperty",
    summary: "Delete a database property",
    description:
      "Soft-deletes a non-title property from a database collection while preserving stored row values. " +
      "Requires page.update on the database page and an empty JSON body `{}`.",
    tags: ["databases"],
    auth: "session",
    method: "DELETE",
    params: WorkspacePropertyParams,
    body: DeletePropertyBody,
    response: {
      status: 200,
      schema: PropertyResponse,
      description: "The soft-deleted property",
      example: { property: PROPERTY_EXAMPLE },
    },
    errors: [...DB_WRITE_ROUTE_ERRORS, "PAGE_TRASHED"],
  }),
};
