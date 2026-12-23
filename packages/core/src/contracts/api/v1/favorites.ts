import { z } from "zod";
import { CollectionId, PageId, TeamId } from "../../ids.ts";
import { Instant } from "../../stored/date.ts";
import { ICON_MAX, TITLE_MAX } from "./pages.ts";

const TEAM_ID = "01950000-0000-7000-8000-000000000020";
const PAGE_ID = "01950000-0000-7000-8000-000000000030";
const AT = "2026-12-09T11:00:00.000Z";

const FAVORITE_EXAMPLE = {
  pageId: PAGE_ID,
  title: "Roadmap",
  icon: null,
  teamId: TEAM_ID,
  parentType: "team" as const,
  collectionId: null,
  position: "a0",
  createdAt: AT,
};

export const FavoriteItem = z
  .object({
    pageId: PageId,
    title: z.string().max(TITLE_MAX),
    icon: z.string().max(ICON_MAX).nullable(),
    teamId: TeamId,
    parentType: z.enum(["team", "page", "collection"]),
    collectionId: CollectionId.nullable(),
    position: z.string(),
    createdAt: Instant,
  })
  .meta({
    id: "FavoriteItem",
    description: "A favorited page for the current user in the workspace",
    examples: [FAVORITE_EXAMPLE],
  });
export type FavoriteItem = z.infer<typeof FavoriteItem>;

export const FavoriteList = z
  .object({ items: z.array(FavoriteItem) })
  .meta({
    id: "FavoriteList",
    description: "Ordered list of the current user's favorited live, readable pages",
    examples: [{ items: [FAVORITE_EXAMPLE] }],
  });
export type FavoriteList = z.infer<typeof FavoriteList>;

export const FavoriteResponse = z
  .object({ item: FavoriteItem })
  .meta({
    id: "FavoriteResponse",
    description: "A single favorite entry",
    examples: [{ item: FAVORITE_EXAMPLE }],
  });
export type FavoriteResponse = z.infer<typeof FavoriteResponse>;

export const ReorderFavoriteInput = z
  .strictObject({
    pageId: PageId,
    afterPageId: PageId.nullable(),
  })
  .meta({
    id: "ReorderFavoriteInput",
    description: "Move a favorited page after another favorite (null = first)",
    examples: [{ pageId: PAGE_ID, afterPageId: null }],
  });
export type ReorderFavoriteInput = z.infer<typeof ReorderFavoriteInput>;

export const DeleteFavoriteResponse = z
  .object({ pageId: PageId })
  .meta({
    id: "DeleteFavoriteResponse",
    description: "Confirmation that a page was removed from favorites",
    examples: [{ pageId: PAGE_ID }],
  });
export type DeleteFavoriteResponse = z.infer<typeof DeleteFavoriteResponse>;
