import { z } from "zod";
import { CollectionId, PageId, ViewId } from "../../ids.ts";
import { ViewConfig, ViewType } from "../../stored/view-config.ts";

const COLLECTION_ID = "01950000-0000-7000-8000-000000000050";
const VIEW_ID = "01950000-0000-7000-8000-000000000080";
const TITLE_PROPERTY_ID = "01950000-0000-7000-8000-000000000060";

export const VIEW_CONFIG_EXAMPLE = {
  v: 1,
  id: VIEW_ID,
  name: "Table",
  type: "table",
  visible: [TITLE_PROPERTY_ID],
  widths: {},
  sorts: [],
  quickFilters: [],
} as const;
export const VIEW_EXAMPLE = { collectionId: COLLECTION_ID, hostPageId: null, config: VIEW_CONFIG_EXAMPLE, position: "a0", version: 1 } as const;

export const View = z
  .object({
    collectionId: CollectionId,
    hostPageId: PageId.nullable(),
    config: ViewConfig,
    position: z.string().min(1).max(256),
    version: z.number().int().min(0),
  })
  .meta({
    id: "View",
    description: "A database view; `hostPageId` is null for a view owned by the database and a page id for a linked view",
    examples: [VIEW_EXAMPLE],
  });
export type View = z.infer<typeof View>;

// ViewConfig without its identity members; every remaining member is optional and filled with defaults by the server.
export const ViewConfigInput = z
  .strictObject(ViewConfig.omit({ v: true, id: true, name: true, type: true }).shape)
  .partial()
  .meta({
    id: "ViewConfigInput",
    description: "Optional view settings for a new view (columns, sorts, filter, group); omitted members get defaults",
    examples: [{ visible: [TITLE_PROPERTY_ID], sorts: [] }],
  });
export type ViewConfigInput = z.infer<typeof ViewConfigInput>;

export const CreateViewBody = z
  .strictObject({
    name: z.string().min(1).max(100),
    type: ViewType,
    hostPageId: PageId.nullable().optional(),
    config: ViewConfigInput.optional(),
    afterViewId: ViewId.nullable().optional(),
  })
  .meta({
    id: "CreateViewBody",
    description: "Add a view to a database: own (no host page) or linked into a host page, after a sibling (null = first)",
    examples: [{ name: "Board", type: "board", hostPageId: null, afterViewId: null }],
  });
export type CreateViewBody = z.infer<typeof CreateViewBody>;

export const ViewResponse = z
  .object({ view: View })
  .meta({ id: "ViewResponse", description: "A single view", examples: [{ view: VIEW_EXAMPLE }] });
export type ViewResponse = z.infer<typeof ViewResponse>;

export const PutViewBody = z
  .strictObject({ config: ViewConfig })
  .meta({
    id: "PutViewBody",
    description: "Replace a view's whole configuration; `config.id` must equal the view id; requires If-Match",
    examples: [{ config: VIEW_CONFIG_EXAMPLE }],
  });
export type PutViewBody = z.infer<typeof PutViewBody>;

export const MoveViewBody = z
  .strictObject({ afterViewId: ViewId.nullable() })
  .meta({ id: "MoveViewBody", description: "Move a view after a sibling view (null = first)", examples: [{ afterViewId: null }] });
export type MoveViewBody = z.infer<typeof MoveViewBody>;

export const DeleteViewBody = z
  .strictObject({})
  .meta({ id: "DeleteViewBody", description: "Empty JSON object; the mutation id travels in the X-TN-Mutation-Id header", examples: [{}] });
export type DeleteViewBody = z.infer<typeof DeleteViewBody>;

export const DeleteViewResponse = z
  .object({ viewId: ViewId })
  .meta({ id: "DeleteViewResponse", description: "The id of the deleted view", examples: [{ viewId: VIEW_ID }] });
export type DeleteViewResponse = z.infer<typeof DeleteViewResponse>;
