import { z } from "zod";
import { CollectionId, PageId, PropertyId, RowId, ViewId } from "../ids.ts";
import { ROW_EXAMPLE, Row } from "../api/v1/rows.ts";
import { VIEW_EXAMPLE, View } from "../api/v1/views.ts";
import { PROPERTY_EXAMPLE, Property } from "../api/v1/properties.ts";
import { PropertyValue } from "../stored/property-value.ts";
import { ENVELOPE } from "./envelope.ts";
import { EXAMPLE_ENVELOPE, EX } from "./examples.ts";

// The database events of /ws protocol 1 (same wire-forever rules as v1.ts, which re-exports them).

const Version = z.number().int().min(0);
const Position = z.string().min(1).max(256);

/** The database events' own fields; the /ws envelope (below) and the stored event (stored.ts) both build from it. */
export const DB_EVENT_FIELDS = {
  "row.created": { collectionId: CollectionId, rowId: RowId, version: Version, row: Row.optional() },
  "row.updated": {
    collectionId: CollectionId,
    rowId: RowId,
    version: Version,
    changedIds: z.array(PropertyId).min(1).max(1_000),
    changed: z.record(PropertyId, PropertyValue).optional(),
    position: Position.optional(), // set when the same write also moved the row
  },
  // A pure move in the manual order; no value changed.
  "row.moved": { collectionId: CollectionId, rowId: RowId, version: Version, position: Position },
  "property.created": {
    collectionId: CollectionId,
    propertyId: PropertyId,
    version: Version,
    collectionVersion: Version,
    property: Property.optional(),
    valuesConverted: z.boolean(),
  },
  "property.updated": {
    collectionId: CollectionId,
    propertyId: PropertyId,
    version: Version,
    collectionVersion: Version,
    property: Property.optional(),
    valuesConverted: z.boolean(),
  },
  "property.deleted": { collectionId: CollectionId, propertyId: PropertyId, collectionVersion: Version },
  // A linked view (hostPageId set) carries ids only: its readers may not be allowed to see the database's config.
  "view.created": { collectionId: CollectionId, viewId: ViewId, hostPageId: PageId.nullable(), version: Version, view: View.optional() },
  "view.updated": { collectionId: CollectionId, viewId: ViewId, hostPageId: PageId.nullable(), version: Version, view: View.optional() },
  "view.deleted": { collectionId: CollectionId, viewId: ViewId, hostPageId: PageId.nullable() },
  "collection.updated": {
    collectionId: CollectionId,
    version: Version,
    description: z.string().max(2_000).optional(),
    descriptionHidden: z.boolean().optional(),
  },
  // The database's templates or its default template changed: refetch the template list.
  "collection.templates_changed": { collectionId: CollectionId, version: Version },
} as const;

export type DbEventName = keyof typeof DB_EVENT_FIELDS;

/** A linked view event never carries the `view` object. */
export function linkedViewHasNoView(e: { hostPageId: string | null; view?: unknown }): boolean {
  return e.hostPageId === null || e.view === undefined;
}
export const LINKED_VIEW_MESSAGE = "a linked view event carries ids only";

const STATUS_PROPERTY_ID = PROPERTY_EXAMPLE.def.id;
const COLLECTION_ID = ROW_EXAMPLE.collectionId;
const VIEW_ID = VIEW_EXAMPLE.config.id;

export const DB_EVENT_EXAMPLE_FIELDS = {
  "row.created": { collectionId: COLLECTION_ID, rowId: ROW_EXAMPLE.id, version: 2, row: ROW_EXAMPLE },
  "row.updated": {
    collectionId: COLLECTION_ID,
    rowId: ROW_EXAMPLE.id,
    version: 3,
    changedIds: [STATUS_PROPERTY_ID],
    changed: { [STATUS_PROPERTY_ID]: "01950000-0000-7000-8000-000000000072" },
  },
  "row.moved": { collectionId: COLLECTION_ID, rowId: ROW_EXAMPLE.id, version: 4, position: "a1" },
  "property.created": {
    collectionId: COLLECTION_ID,
    propertyId: STATUS_PROPERTY_ID,
    version: 1,
    collectionVersion: 2,
    property: PROPERTY_EXAMPLE,
    valuesConverted: false,
  },
  "property.updated": {
    collectionId: COLLECTION_ID,
    propertyId: STATUS_PROPERTY_ID,
    version: 2,
    collectionVersion: 3,
    property: { ...PROPERTY_EXAMPLE, version: 2 },
    valuesConverted: true,
  },
  "property.deleted": { collectionId: COLLECTION_ID, propertyId: STATUS_PROPERTY_ID, collectionVersion: 4 },
  "view.created": { collectionId: COLLECTION_ID, viewId: VIEW_ID, hostPageId: null, version: 1, view: VIEW_EXAMPLE },
  "view.updated": { collectionId: COLLECTION_ID, viewId: VIEW_ID, hostPageId: null, version: 2, view: { ...VIEW_EXAMPLE, version: 2 } },
  "view.deleted": { collectionId: COLLECTION_ID, viewId: VIEW_ID, hostPageId: null },
  "collection.updated": { collectionId: COLLECTION_ID, version: 2, description: "Team tasks" },
  "collection.templates_changed": { collectionId: COLLECTION_ID, version: 3 },
} as const;

/** Example of a linked (ids-only) view event, hosted on EX.pageId. */
export const LINKED_VIEW_EXAMPLE_FIELDS = { collectionId: COLLECTION_ID, viewId: VIEW_ID, hostPageId: EX.pageId, version: 2 } as const;

function dbExample<N extends DbEventName>(event: N) {
  return { ...EXAMPLE_ENVELOPE, event, ...DB_EVENT_EXAMPLE_FIELDS[event] };
}
const linkedExample = (event: "view.created" | "view.updated") => ({ ...EXAMPLE_ENVELOPE, event, ...LINKED_VIEW_EXAMPLE_FIELDS });

const D = DB_EVENT_FIELDS;
export const WsRowCreated = z
  .object({ ...ENVELOPE, event: z.literal("row.created"), ...D["row.created"] })
  .meta({ id: "WsRowCreated", description: "A row was created in a database the recipient can see; `row` is present when small", examples: [dbExample("row.created")] });
export const WsRowUpdated = z
  .object({ ...ENVELOPE, event: z.literal("row.updated"), ...D["row.updated"] })
  .meta({
    id: "WsRowUpdated",
    description: "Row values changed: `changedIds` lists every patched property, `changed` holds the new values it fits (null = cleared)",
    examples: [dbExample("row.updated")],
  });
export const WsRowMoved = z
  .object({ ...ENVELOPE, event: z.literal("row.moved"), ...D["row.moved"] })
  .meta({ id: "WsRowMoved", description: "A row moved in its database's manual order", examples: [dbExample("row.moved")] });
export const WsPropertyCreated = z
  .object({ ...ENVELOPE, event: z.literal("property.created"), ...D["property.created"] })
  .meta({ id: "WsPropertyCreated", description: "A property was added to a database", examples: [dbExample("property.created")] });
export const WsPropertyUpdated = z
  .object({ ...ENVELOPE, event: z.literal("property.updated"), ...D["property.updated"] })
  .meta({
    id: "WsPropertyUpdated",
    description: "A property changed; `valuesConverted` is true when its type change rewrote row values (rows must be refetched)",
    examples: [dbExample("property.updated")],
  });
export const WsPropertyDeleted = z
  .object({ ...ENVELOPE, event: z.literal("property.deleted"), ...D["property.deleted"] })
  .meta({ id: "WsPropertyDeleted", description: "A property was removed from a database", examples: [dbExample("property.deleted")] });
export const WsViewCreated = z
  .object({ ...ENVELOPE, event: z.literal("view.created"), ...D["view.created"] })
  .refine(linkedViewHasNoView, { path: ["view"], message: LINKED_VIEW_MESSAGE })
  .meta({
    id: "WsViewCreated",
    description: "A view was created; a linked view (`hostPageId` set) carries ids only and `teamId` is the host page's team",
    examples: [dbExample("view.created"), linkedExample("view.created")],
  });
export const WsViewUpdated = z
  .object({ ...ENVELOPE, event: z.literal("view.updated"), ...D["view.updated"] })
  .refine(linkedViewHasNoView, { path: ["view"], message: LINKED_VIEW_MESSAGE })
  .meta({
    id: "WsViewUpdated",
    description: "A view's configuration or position changed; a linked view (`hostPageId` set) carries ids only and `teamId` is the host page's team",
    examples: [dbExample("view.updated"), linkedExample("view.updated")],
  });
export const WsViewDeleted = z
  .object({ ...ENVELOPE, event: z.literal("view.deleted"), ...D["view.deleted"] })
  .meta({ id: "WsViewDeleted", description: "A view was deleted; `hostPageId` is set for a linked view", examples: [dbExample("view.deleted")] });
export const WsCollectionUpdated = z
  .object({ ...ENVELOPE, event: z.literal("collection.updated"), ...D["collection.updated"] })
  .meta({ id: "WsCollectionUpdated", description: "A database's description changed or was hidden or shown", examples: [dbExample("collection.updated")] });

export const WsCollectionTemplatesChanged = z
  .object({ ...ENVELOPE, event: z.literal("collection.templates_changed"), ...D["collection.templates_changed"] })
  .meta({ id: "WsCollectionTemplatesChanged", description: "A database's templates or default template changed; refetch them", examples: [dbExample("collection.templates_changed")] });

export const DbEvent = z
  .discriminatedUnion("event", [
    WsRowCreated,
    WsRowUpdated,
    WsRowMoved,
    WsPropertyCreated,
    WsPropertyUpdated,
    WsPropertyDeleted,
    WsViewCreated,
    WsViewUpdated,
    WsViewDeleted,
    WsCollectionUpdated,
    WsCollectionTemplatesChanged,
  ])
  .meta({ id: "WsDbEvent", description: "Every database event as delivered on /ws, discriminated by `event`", examples: [dbExample("row.updated")] });
export type DbEvent = z.infer<typeof DbEvent>;
