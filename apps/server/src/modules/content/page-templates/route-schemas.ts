import { ApplyPageTemplateBody, ListPageTemplatesQuery, ListPageTemplatesResponse, PageResponse, PageTemplateId, WorkspaceParams } from "@tn/core/contracts";
import { routeSchema } from "../../../http/route-doc.ts";

const WORKSPACE_ID = "01950000-0000-7000-8000-000000000010";
const TEAM_ID = "01950000-0000-7000-8000-000000000020";
const USER_ID = "01950000-0000-7000-8000-000000000001";
const PAGE_ID = "01950000-0000-7000-8000-000000000030";

const PAGE = {
  id: PAGE_ID,
  workspaceId: WORKSPACE_ID,
  teamId: TEAM_ID,
  parentType: "team" as const,
  parentPageId: null,
  collectionId: null,
  title: "Habit tracker",
  icon: "🌱",
  position: "a0",
  version: 1,
  createdBy: USER_ID,
  updatedAt: "2026-12-09T11:00:00.000Z",
  trashedAt: null,
};

const TEMPLATE = {
  id: "habit-tracker",
  version: 1,
  title: "Habit tracker",
  description: "One row a day, one checkbox per habit.",
  category: "Personal",
  icon: "🌱",
  cover: { v: 1 as const, kind: "gallery" as const, id: "meadow" },
  preview: [{ kind: "text" as const, text: "Tick what you did today." }],
};

/** The documentation of the page template routes; `routes.ts` binds handlers. */
export const pageTemplateRouteSchemas = {
  listPageTemplates: routeSchema({
    operationId: "listPageTemplates",
    summary: "List the page templates",
    description:
      "Returns the built-in page templates in gallery order, each with a text preview of the page it creates. " +
      "Sample dates are relative to today in `zone`. Not the templates of a database: see listTemplates.",
    tags: ["pages"],
    auth: "session",
    params: WorkspaceParams,
    querystring: ListPageTemplatesQuery,
    response: { status: 200, schema: ListPageTemplatesResponse, description: "The page templates", example: { templates: [TEMPLATE] } },
    errors: ["NOT_FOUND"],
  }),
  applyPageTemplate: routeSchema({
    operationId: "applyPageTemplate",
    summary: "Create a page from a page template",
    description:
      "Creates one page holding everything the template has (databases with sample rows, views, subpages), all or nothing. " +
      "It is placed as createPage places a page; a database cannot be the parent. Moving the page to Trash removes all of it. " +
      "Send X-TN-Mutation-Id to make a retry return the same page.",
    tags: ["pages"],
    auth: "session",
    params: WorkspaceParams.extend({ templateId: PageTemplateId }),
    body: ApplyPageTemplateBody,
    response: { status: 201, schema: PageResponse, description: "The created page", example: { page: PAGE } },
    errors: ["NOT_FOUND", "INVALID_PARENT", "FORBIDDEN", "IDEMPOTENCY_CONFLICT"],
  }),
};
