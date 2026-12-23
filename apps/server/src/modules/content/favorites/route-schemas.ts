import {
  DeleteFavoriteResponse,
  EmptyBody,
  FavoriteList,
  FavoriteResponse,
  ReorderFavoriteInput,
  WorkspacePageParams,
  WorkspaceParams,
} from "@tn/core/contracts";
import { routeSchema } from "../../../http/route-doc.ts";

const TEAM_ID = "01950000-0000-7000-8000-000000000020";
const PAGE_ID = "01950000-0000-7000-8000-000000000030";
const AT = "2026-12-09T11:00:00.000Z";

const FAVORITE_ITEM = {
  pageId: PAGE_ID,
  title: "Roadmap",
  icon: null,
  teamId: TEAM_ID,
  parentType: "team" as const,
  collectionId: null,
  position: "a0",
  createdAt: AT,
};

/** Documentation (operationId, schemas, examples) of the four favorites routes; `routes.ts` binds handlers. */
export const favoriteRouteSchemas = {
  listFavorites: routeSchema({
    operationId: "listFavorites",
    summary: "List the current user's favorited pages",
    description:
      "Returns the caller's favorited pages in this workspace, ordered by position. " +
      "Trashed pages and pages in teams the caller can no longer read are omitted.",
    tags: ["pages"],
    auth: "session",
    params: WorkspaceParams,
    response: {
      status: 200,
      schema: FavoriteList,
      description: "The ordered favorites list",
      example: { items: [FAVORITE_ITEM] },
    },
    errors: ["NOT_FOUND"],
  }),
  addFavorite: routeSchema({
    operationId: "addFavorite",
    summary: "Add a page to favorites",
    description:
      "Idempotently adds a live, readable page to the caller's favorites in this workspace. " +
      "A trashed page answers 409 PAGE_TRASHED.",
    tags: ["pages"],
    auth: "session",
    method: "PUT",
    params: WorkspacePageParams,
    body: EmptyBody,
    response: {
      status: 200,
      schema: FavoriteResponse,
      description: "The favorite entry",
      example: { item: FAVORITE_ITEM },
    },
    errors: ["NOT_FOUND", "PAGE_TRASHED"],
  }),
  removeFavorite: routeSchema({
    operationId: "removeFavorite",
    summary: "Remove a page from favorites",
    description: "Idempotently removes a page from the caller's favorites in this workspace.",
    tags: ["pages"],
    auth: "session",
    method: "DELETE",
    params: WorkspacePageParams,
    body: EmptyBody,
    response: {
      status: 200,
      schema: DeleteFavoriteResponse,
      description: "The removed page id",
      example: { pageId: PAGE_ID },
    },
    errors: ["NOT_FOUND"],
  }),
  reorderFavorite: routeSchema({
    operationId: "reorderFavorite",
    summary: "Reorder a favorited page",
    description: "Moves a favorited page after another favorite in the caller's list (afterPageId null = first).",
    tags: ["pages"],
    auth: "session",
    method: "PATCH",
    params: WorkspaceParams,
    body: ReorderFavoriteInput,
    response: {
      status: 200,
      schema: FavoriteResponse,
      description: "The reordered favorite entry",
      example: { item: FAVORITE_ITEM },
    },
    errors: ["NOT_FOUND", "VALIDATION_FAILED"],
  }),
};
