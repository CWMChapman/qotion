import { z } from "zod";
import { CollectionId, PropertyId } from "../../ids.ts";
import { PropertyDef, PropertyType } from "../../stored/property-def.ts";

export const PROPERTY_NAME_MAX = 100;

const COLLECTION_ID = "01950000-0000-7000-8000-000000000050";
const TITLE_PROPERTY_ID = "01950000-0000-7000-8000-000000000060";
const STATUS_PROPERTY_ID = "01950000-0000-7000-8000-000000000061";

export const TITLE_DEF_EXAMPLE = { v: 1, id: TITLE_PROPERTY_ID, name: "Name", type: "title", config: {} } as const;
export const STATUS_DEF_EXAMPLE = {
  v: 1,
  id: STATUS_PROPERTY_ID,
  name: "Status",
  type: "status",
  config: {
    options: [
      { id: "01950000-0000-7000-8000-000000000070", name: "Not started", color: "gray" },
      { id: "01950000-0000-7000-8000-000000000071", name: "In progress", color: "blue" },
      { id: "01950000-0000-7000-8000-000000000072", name: "Done", color: "green" },
    ],
    groups: [
      { id: "to_do", name: "To-do", optionIds: ["01950000-0000-7000-8000-000000000070"] },
      { id: "in_progress", name: "In progress", optionIds: ["01950000-0000-7000-8000-000000000071"] },
      { id: "complete", name: "Complete", optionIds: ["01950000-0000-7000-8000-000000000072"] },
    ],
  },
} as const;

export const PROPERTY_EXAMPLE = { collectionId: COLLECTION_ID, def: STATUS_DEF_EXAMPLE, position: "a1", version: 1 } as const;

export const Property = z
  .object({ collectionId: CollectionId, def: PropertyDef, position: z.string().min(1).max(256), version: z.number().int().min(0) })
  .meta({
    id: "Property",
    description: "A database property: its definition, order among the properties and version (bumped on every change)",
    examples: [PROPERTY_EXAMPLE],
  });
export type Property = z.infer<typeof Property>;

export const CreatePropertyBody = z
  .strictObject({
    name: z.string().min(1).max(PROPERTY_NAME_MAX),
    type: PropertyType,
    config: z.record(z.string(), z.unknown()).optional(),
    /** `false`: the caller places the column itself. Otherwise the new property is added to the database's table views. */
    showInViews: z.boolean().optional(),
  })
  .meta({
    id: "CreatePropertyBody",
    description: "Add a property to a database; `config` defaults by type and is validated against the type (title cannot be added)",
    examples: [{ name: "Priority", type: "select", config: { options: [] } }],
  });
export type CreatePropertyBody = z.infer<typeof CreatePropertyBody>;

export const PropertyResponse = z
  .object({ property: Property })
  .meta({ id: "PropertyResponse", description: "A single property", examples: [{ property: PROPERTY_EXAMPLE }] });
export type PropertyResponse = z.infer<typeof PropertyResponse>;

export const PutPropertyBody = z
  .strictObject({ name: z.string().min(1).max(PROPERTY_NAME_MAX), type: PropertyType, config: z.record(z.string(), z.unknown()) })
  .meta({
    id: "PutPropertyBody",
    description: "Replace a property's name, type and config; requires If-Match with the property version",
    examples: [{ name: "Status", type: "status", config: STATUS_DEF_EXAMPLE.config }],
  });
export type PutPropertyBody = z.infer<typeof PutPropertyBody>;

export const PutPropertyResponse = z
  .object({ property: Property, convertedRows: z.number().int().min(0) })
  .meta({
    id: "PutPropertyResponse",
    description: "The updated property and how many rows had their value converted to the new type",
    examples: [{ property: PROPERTY_EXAMPLE, convertedRows: 0 }],
  });
export type PutPropertyResponse = z.infer<typeof PutPropertyResponse>;

export const DeletePropertyBody = z
  .strictObject({})
  .meta({ id: "DeletePropertyBody", description: "Empty JSON object; the mutation id travels in the X-TN-Mutation-Id header", examples: [{}] });
export type DeletePropertyBody = z.infer<typeof DeletePropertyBody>;

export const MovePropertyBody = z
  .strictObject({ afterPropertyId: PropertyId.nullable() })
  .meta({ id: "MovePropertyBody", description: "Move a property after a sibling property of the same database (null = first)", examples: [{ afterPropertyId: null }] });
export type MovePropertyBody = z.infer<typeof MovePropertyBody>;

/** `If-Match` header: the version the client last saw, as decimal digits. */
export const IfMatchHeader = z
  .string()
  .regex(/^\d{1,15}$/)
  .transform(Number)
  .meta({ id: "IfMatchHeader", description: "Version the client last saw, as decimal digits", examples: ["3"] });
export type IfMatchHeader = z.infer<typeof IfMatchHeader>;
