import {
  CreatePageInput,
  DeletePageResponse,
  DuplicatePageInput,
  DuplicatePageResponse,
  EmptyBody,
  MoveBlocksBody,
  MoveBlocksResponse,
  MovePageInput,
  MovePageResponse,
  PageDetail,
  PageResponse,
  PageTree,
  PatchPageInput,
  RestorePageResponse,
  TrashList,
  TrashPageResponse,
  TrashQuery,
  WorkspaceParams,
  WorkspacePageParams,
} from "@tn/core/contracts";
import { routeSchema } from "../../../http/route-doc.ts";

const WORKSPACE_ID = "01950000-0000-7000-8000-000000000010";
const TEAM_ID = "01950000-0000-7000-8000-000000000020";
const USER_ID = "01950000-0000-7000-8000-000000000001";
const PAGE_ID = "01950000-0000-7000-8000-000000000030";
const CHILD_ID = "01950000-0000-7000-8000-000000000031";
const AT = "2026-12-09T11:00:00.000Z";

const PAGE = {
  id: PAGE_ID,
  workspaceId: WORKSPACE_ID,
  teamId: TEAM_ID,
  parentType: "team" as const,
  parentPageId: null,
  collectionId: null,
  title: "Roadmap",
  icon: null,
  position: "a0",
  version: 1,
  createdBy: USER_ID,
  updatedAt: AT,
  trashedAt: null,
};

const TRASHED = { ...PAGE, trashedAt: AT };

/** The documentation (operationId, schemas, examples) of the nine page and trash routes; `routes.ts` binds handlers. */
export const pageRouteSchemas = {
  getPageTree: routeSchema({
    operationId: "getPageTree",
    summary: "Get the page tree",
    description:
      "Returns the non-trashed pages of every team the caller can see (at most 5,000), with those teams. " +
      "Pages of private teams the caller is not in are absent.",
    tags: ["pages"],
    auth: "session",
    params: WorkspaceParams,
    response: {
      status: 200,
      schema: PageTree,
      description: "The visible teams and their pages",
      example: { teams: [{ id: TEAM_ID, name: "General", visibility: "open", kind: "team" }], pages: [PAGE] },
    },
    errors: ["NOT_FOUND"],
  }),
  createPage: routeSchema({
    operationId: "createPage",
    summary: "Create a page",
    description:
      "Creates a page under a team root or under a parent page, after a sibling (afterId null = first). " +
      "The page's team is always its parent's team; a different teamId is INVALID_PARENT. " +
      "Send X-TN-Mutation-Id to make a retry return the same page.",
    tags: ["pages"],
    auth: "session",
    params: WorkspaceParams,
    body: CreatePageInput,
    response: { status: 201, schema: PageResponse, description: "The created page", example: { page: PAGE } },
    errors: ["NOT_FOUND", "INVALID_PARENT", "FORBIDDEN", "IDEMPOTENCY_CONFLICT"],
  }),
  getPage: routeSchema({
    operationId: "getPage",
    summary: "Get a page",
    description:
      "Returns a page with its breadcrumbs (root first, ending with the page) and whether the caller may edit it. " +
      "A page of another workspace or of a private team the caller is not in answers 404.",
    tags: ["pages"],
    auth: "session",
    params: WorkspacePageParams,
    response: {
      status: 200,
      schema: PageDetail,
      description: "The page, its breadcrumbs and canEdit",
      example: { page: PAGE, breadcrumbs: [{ id: PAGE_ID, title: "Roadmap" }], canEdit: true },
    },
    errors: ["NOT_FOUND"],
  }),
  patchPage: routeSchema({
    operationId: "patchPage",
    summary: "Change a page's title, icon, format or cover",
    description:
      "Field-level patch of title, icon, fullWidth, smallText and cover (null removes it). Pass If-Match with the " +
      "page version to reject a stale write. A file cover must be an image of this workspace the caller can read. " +
      "A trashed page answers PAGE_TRASHED.",
    tags: ["pages"],
    auth: "session",
    method: "PATCH",
    params: WorkspacePageParams,
    body: PatchPageInput,
    response: { status: 200, schema: PageResponse, description: "The updated page", example: { page: PAGE } },
    errors: ["NOT_FOUND", "PAGE_TRASHED", "STALE_VERSION", "FORBIDDEN"],
  }),
  movePage: routeSchema({
    operationId: "movePage",
    summary: "Move a page with its subtree",
    description:
      "Moves a page to a team root or under a parent, after a sibling. The whole subtree takes the destination team. " +
      "Needs move rights in both the source and the destination team; a cycle or a trashed parent is INVALID_PARENT.",
    tags: ["pages"],
    auth: "session",
    params: WorkspacePageParams,
    body: MovePageInput,
    response: {
      status: 200,
      schema: MovePageResponse,
      description: "The moved page and every id in the moved subtree",
      example: { page: PAGE, movedIds: [PAGE_ID, CHILD_ID] },
    },
    errors: ["NOT_FOUND", "INVALID_PARENT", "PAGE_TRASHED", "FORBIDDEN"],
  }),
  trashPage: routeSchema({
    operationId: "trashPage",
    summary: "Move a page and its subtree to the trash",
    description:
      "Trashes the page and every live descendant as one group; the body is an empty JSON object. " +
      "Pages already in the trash under it keep their own group.",
    tags: ["pages"],
    auth: "session",
    method: "POST",
    params: WorkspacePageParams,
    body: EmptyBody,
    response: {
      status: 200,
      schema: TrashPageResponse,
      description: "Every id moved to the trash",
      example: { trashedIds: [PAGE_ID, CHILD_ID] },
    },
    errors: ["NOT_FOUND", "INVALID_PARENT", "PAGE_TRASHED", "FORBIDDEN"],
  }),
  restorePage: routeSchema({
    operationId: "restorePage",
    summary: "Restore a page from the trash",
    description:
      "Restores the page's trash group, or only its own subtree for a page trashed with its parent. It returns to its " +
      "original parent when that is live, otherwise to the root of its team. The body is an empty JSON object.",
    tags: ["trash"],
    auth: "session",
    method: "POST",
    params: WorkspacePageParams,
    body: EmptyBody,
    response: {
      status: 200,
      schema: RestorePageResponse,
      description: "The restored page, every restored id and where it landed",
      example: { page: PAGE, restoredIds: [PAGE_ID, CHILD_ID], restoredTo: "original" },
    },
    errors: ["NOT_FOUND", "NOT_TRASHED", "PAGE_TRASHED", "FORBIDDEN"],
  }),
  deletePageForever: routeSchema({
    operationId: "deletePageForever",
    summary: "Delete a trashed page forever",
    description:
      "Deletes a trashed page and its whole subtree for good; the body is an empty JSON object. " +
      "Only an owner or admin of the workspace, or an owner of the page's team, may do this.",
    tags: ["trash"],
    auth: "session",
    method: "DELETE",
    params: WorkspacePageParams,
    body: EmptyBody,
    response: {
      status: 200,
      schema: DeletePageResponse,
      description: "Every id deleted",
      example: { deletedIds: [PAGE_ID, CHILD_ID] },
    },
    errors: ["NOT_FOUND", "INVALID_PARENT", "NOT_TRASHED", "FORBIDDEN"],
  }),
  listTrash: routeSchema({
    operationId: "listTrash",
    summary: "List the trash",
    description:
      "Lists trashed page groups of the teams the caller can see, newest first, one item per group root. " +
      "Page with the opaque cursor.",
    tags: ["trash"],
    auth: "session",
    params: WorkspaceParams,
    querystring: TrashQuery,
    response: {
      status: 200,
      schema: TrashList,
      description: "One page of the trash",
      example: {
        items: [
          { id: PAGE_ID, title: TRASHED.title, teamId: TEAM_ID, trashedAt: AT, trashedBy: USER_ID, parentTitle: null },
          { id: CHILD_ID, title: "Old tasks", teamId: TEAM_ID, trashedAt: AT, trashedBy: USER_ID, parentTitle: null, isDatabase: true },
        ],
        nextCursor: null,
      },
    },
    errors: ["NOT_FOUND"],
  }),
  duplicatePage: routeSchema({
    operationId: "duplicatePage",
    summary: "Duplicate a page or database row",
    description:
      "Creates a copy of the page (or database row) right after the original among its siblings with '<title> (copy)'. " +
      "Copies the body, properties, subtree (when includeChildren is true, the default), inline databases, and linked views.",
    tags: ["pages"],
    auth: "session",
    method: "POST",
    params: WorkspacePageParams,
    body: DuplicatePageInput,
    response: {
      status: 201,
      schema: DuplicatePageResponse,
      description: "The duplicated root page and all copied page ids",
      example: { page: { ...PAGE, title: "Roadmap (copy)" }, copiedIds: [PAGE_ID, CHILD_ID] },
    },
    errors: ["NOT_FOUND", "INVALID_PARENT", "PAGE_TRASHED", "FORBIDDEN", "SUBTREE_TOO_LARGE"],
  }),
};

/** Block Move to. */
export const blockRouteSchemas = {
  moveBlocks: routeSchema({
    operationId: "moveBlocks",
    summary: "Move blocks to another page",
    description:
      "Moves blocks with their children from this page to another page of the workspace, which must not be a " +
      "database. Needs edit rights on both pages. A repeated clientMutationId moves nothing again.",
    tags: ["pages"],
    auth: "session",
    method: "POST",
    params: WorkspacePageParams,
    body: MoveBlocksBody,
    response: {
      status: 200,
      schema: MoveBlocksResponse,
      description: "The target page and the moved block ids",
      example: { targetPageId: CHILD_ID, blockIds: ["block-1"] },
    },
    errors: ["NOT_FOUND", "INVALID_PARENT", "PAGE_TRASHED", "FORBIDDEN", "DOC_TOO_LARGE", "IDEMPOTENCY_CONFLICT"],
  }),
};
