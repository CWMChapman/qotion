import { z } from "zod";
import { CollectionId, PageId, TeamId, ViewId, WorkspaceId } from "../../ids.ts";
import { Instant } from "../../stored/date.ts";
import { PROPERTY_EXAMPLE, Property, TITLE_DEF_EXAMPLE } from "./properties.ts";
import { VIEW_EXAMPLE, View } from "./views.ts";

export const COLLECTION_TITLE_MAX = 200;
export const COLLECTION_DESCRIPTION_MAX = 2_000;
export const COLLECTIONS_LIST_LIMIT_MAX = 50;
export const COLLECTIONS_LIST_LIMIT_DEFAULT = 20;

const WORKSPACE_ID = "01950000-0000-7000-8000-000000000010";
const TEAM_ID = "01950000-0000-7000-8000-000000000020";
const COLLECTION_ID = "01950000-0000-7000-8000-000000000050";
const AT = "2026-12-09T11:00:00.000Z";

export const COLLECTION_EXAMPLE = {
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

export const Collection = z
  .object({
    id: CollectionId,
    workspaceId: WorkspaceId,
    teamId: TeamId,
    title: z.string().max(2_000),
    description: z.string().max(COLLECTION_DESCRIPTION_MAX),
    isInline: z.boolean(),
    parentPageId: PageId.nullable(),
    version: z.number().int().min(0),
    createdAt: Instant,
    updatedAt: Instant,
    descriptionHidden: z.boolean().optional(), // absent reads as false
  })
  .meta({
    id: "Collection",
    description: "A database. Its id is also the id of the database page; `isInline` databases live inside a host page",
    examples: [COLLECTION_EXAMPLE],
  });
export type Collection = z.infer<typeof Collection>;

export const CollectionBundle = z
  .object({ collection: Collection, properties: z.array(Property), views: z.array(View) })
  .meta({
    id: "CollectionBundle",
    description: "A database with its live properties (by position) and the views of the requested set",
    examples: [
      {
        collection: COLLECTION_EXAMPLE,
        properties: [{ ...PROPERTY_EXAMPLE, def: TITLE_DEF_EXAMPLE, position: "a0" }],
        views: [VIEW_EXAMPLE],
      },
    ],
  });
export type CollectionBundle = z.infer<typeof CollectionBundle>;

export const CreateCollectionBody = z
  .strictObject({
    parent: z.discriminatedUnion("type", [
      z.strictObject({ type: z.literal("team"), teamId: TeamId }),
      z.strictObject({ type: z.literal("page"), pageId: PageId }),
    ]),
    inline: z.boolean(),
    title: z.string().max(COLLECTION_TITLE_MAX).optional(),
  })
  .refine((body) => !body.inline || body.parent.type === "page", { path: ["inline"], message: "an inline database needs a page parent" })
  .meta({
    id: "CreateCollectionBody",
    description: "Create a database under a team root or a page; an inline database must have a page parent",
    examples: [{ parent: { type: "team", teamId: TEAM_ID }, inline: false, title: "Tasks" }],
  });
export type CreateCollectionBody = z.infer<typeof CreateCollectionBody>;

export const DuplicateCollectionBody = z
  .strictObject({
    /** The caller will put the copy in a block of the host page: an inline copy no block claims goes to Trash. */
    forBlock: z.boolean().optional(),
  })
  .meta({
    id: "DuplicateCollectionBody",
    description: "`forBlock` marks an inline copy made for a new block: it goes to Trash when no block of its page claims it",
    examples: [{ forBlock: true }],
  });
export type DuplicateCollectionBody = z.infer<typeof DuplicateCollectionBody>;

export const GetCollectionQuery = z
  .object({ viewId: ViewId.optional() })
  .meta({
    id: "GetCollectionQuery",
    description: "Without `viewId` the bundle holds the database's own views; with a view id it holds that view's sibling views",
    examples: [{ viewId: "01950000-0000-7000-8000-000000000080" }],
  });
export type GetCollectionQuery = z.infer<typeof GetCollectionQuery>;

export const ListCollectionsQuery = z
  .object({
    q: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(COLLECTIONS_LIST_LIMIT_MAX).default(COLLECTIONS_LIST_LIMIT_DEFAULT),
  })
  .meta({
    id: "ListCollectionsQuery",
    description: "Find databases the caller can read by title (at most 200 characters), 1-50 results (default 20)",
    examples: [{ q: "tasks", limit: 20 }],
  });
export type ListCollectionsQuery = z.infer<typeof ListCollectionsQuery>;

export const CollectionListItem = z
  .object({ id: CollectionId, title: z.string().max(2_000), teamId: TeamId, isInline: z.boolean() })
  .meta({
    id: "CollectionListItem",
    description: "A readable database in a picker list",
    examples: [{ id: COLLECTION_ID, title: "Tasks", teamId: TEAM_ID, isInline: false }],
  });
export type CollectionListItem = z.infer<typeof CollectionListItem>;

export const ListCollectionsResponse = z
  .object({ items: z.array(CollectionListItem).max(COLLECTIONS_LIST_LIMIT_MAX) })
  .meta({
    id: "ListCollectionsResponse",
    description: "Readable databases matching the query",
    examples: [{ items: [{ id: COLLECTION_ID, title: "Tasks", teamId: TEAM_ID, isInline: false }] }],
  });
export type ListCollectionsResponse = z.infer<typeof ListCollectionsResponse>;

export const PatchCollectionBody = z
  .strictObject({ description: z.string().max(COLLECTION_DESCRIPTION_MAX).optional(), descriptionHidden: z.boolean().optional() })
  .refine((body) => body.description !== undefined || body.descriptionHidden !== undefined, {
    message: "give description or descriptionHidden",
  })
  .meta({
    id: "PatchCollectionBody",
    description: "Set the database description (at most 2,000 characters) and/or hide it",
    examples: [{ description: "Team tasks" }, { descriptionHidden: true }],
  });
export type PatchCollectionBody = z.infer<typeof PatchCollectionBody>;
