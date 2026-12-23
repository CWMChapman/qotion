import {
  CollectionId,
  CreateTemplateBody,
  EmptyBody,
  ListTemplatesResponse,
  MoveTemplateBody,
  PageId,
  SetDefaultTemplateBody,
  TemplateSummary,
  WorkspaceId,
} from "@tn/core/contracts";
import { z } from "zod";
import { routeSchema } from "../../../http/route-doc.ts";

// Database templates; bound in `routes.ts`.

const TEMPLATE_ID = "01950000-0000-7000-8000-000000000030";
const TEMPLATE = { id: PageId.parse(TEMPLATE_ID), title: "Bug", icon: null, position: "a0" };

const CollectionParams = z.object({ workspaceId: WorkspaceId, id: CollectionId });
const TemplateParams = CollectionParams.extend({ templateId: PageId });

export const templateRouteSchemas = {
  listTemplates: routeSchema({
    operationId: "listTemplates",
    summary: "List a database's templates",
    description: "Returns the database's templates by position and its default template (null = Empty).",
    tags: ["databases"],
    auth: "session",
    params: CollectionParams,
    response: {
      status: 200,
      schema: ListTemplatesResponse,
      description: "The templates and the default",
      example: { templates: [TEMPLATE], defaultTemplateId: null },
    },
    errors: ["NOT_FOUND"],
  }),
  createTemplate: routeSchema({
    operationId: "createTemplate",
    summary: "Create a database template",
    description: "Creates an empty template page in the database. Needs edit rights on the database page.",
    tags: ["databases"],
    auth: "session",
    method: "POST",
    params: CollectionParams,
    body: CreateTemplateBody,
    response: { status: 201, schema: TemplateSummary, description: "The created template", example: TEMPLATE },
    errors: ["NOT_FOUND", "FORBIDDEN", "PAGE_TRASHED", "IDEMPOTENCY_CONFLICT"],
  }),
  duplicateTemplate: routeSchema({
    operationId: "duplicateTemplate",
    summary: "Duplicate a database template",
    description: "Copies a template with its values and body, after the original. The body is an empty JSON object.",
    tags: ["databases"],
    auth: "session",
    method: "POST",
    params: TemplateParams,
    body: EmptyBody,
    response: { status: 201, schema: TemplateSummary, description: "The copy", example: TEMPLATE },
    errors: ["NOT_FOUND", "FORBIDDEN", "PAGE_TRASHED", "IDEMPOTENCY_CONFLICT"],
  }),
  deleteTemplate: routeSchema({
    operationId: "deleteTemplate",
    summary: "Delete a database template forever",
    description: "Deletes a template for good (templates have no trash); the body is an empty JSON object.",
    tags: ["databases"],
    auth: "session",
    method: "DELETE",
    params: TemplateParams,
    body: EmptyBody,
    response: { status: 200, schema: EmptyBody, description: "Deleted", example: {} },
    errors: ["NOT_FOUND", "FORBIDDEN", "PAGE_TRASHED", "IDEMPOTENCY_CONFLICT"],
  }),
  moveTemplate: routeSchema({
    operationId: "moveTemplate",
    summary: "Reorder a database template",
    description: "Moves a template after another one (`afterTemplateId: null` puts it first).",
    tags: ["databases"],
    auth: "session",
    method: "PUT",
    params: TemplateParams,
    body: MoveTemplateBody,
    response: {
      status: 200,
      schema: ListTemplatesResponse,
      description: "The templates in their new order",
      example: { templates: [TEMPLATE], defaultTemplateId: null },
    },
    errors: ["NOT_FOUND", "FORBIDDEN", "PAGE_TRASHED", "IDEMPOTENCY_CONFLICT"],
  }),
  setDefaultTemplate: routeSchema({
    operationId: "setDefaultTemplate",
    summary: "Set the default template",
    description: "Sets the template New uses, for one view or for all views of the database (null = Empty).",
    tags: ["databases"],
    auth: "session",
    method: "PUT",
    params: CollectionParams,
    body: SetDefaultTemplateBody,
    response: {
      status: 200,
      schema: ListTemplatesResponse,
      description: "The templates and the default",
      example: { templates: [TEMPLATE], defaultTemplateId: TEMPLATE.id },
    },
    errors: ["NOT_FOUND", "FORBIDDEN", "PAGE_TRASHED", "STALE_VERSION", "IDEMPOTENCY_CONFLICT", "VALIDATION_FAILED"],
  }),
};
