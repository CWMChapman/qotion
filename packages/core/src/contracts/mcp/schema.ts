import { z } from "zod";
import { COLLECTION_DESCRIPTION_MAX } from "../api/v1/collections.ts";
import { ViewType } from "../stored/view-config.ts";
import {
  DatabaseParentRef,
  FormulaSpec,
  Id,
  McpFilter,
  McpSort,
  McpWarnings,
  OptionSpec,
  OptionUpdate,
  PageCoverLink,
  PageIcon,
  PropertyRef,
  PropertySpec,
  SchemaEntry,
  TITLE_MAX,
} from "./common.ts";
import { McpGroupBy, viewSettingsShape } from "./view.ts";

const MAX_PROPERTIES = 50;
const DatabaseDescription = z.string().max(COLLECTION_DESCRIPTION_MAX).meta({ description: "Plain text shown under the database title" });
const Ops = <T extends z.ZodType>(item: T) => z.array(item).min(1).max(MAX_PROPERTIES).optional();

export const CreateDatabaseInput = z
  .strictObject({
    parent: DatabaseParentRef,
    workspace_id: Id.optional(),
    title: z.string().max(TITLE_MAX),
    inline: z.boolean().default(false),
    description: DatabaseDescription.optional(),
    icon: PageIcon.optional(),
    cover: PageCoverLink.optional(),
    properties: z.array(PropertySpec).max(MAX_PROPERTIES),
  })
  .meta({ id: "McpCreateDatabaseInput", description: "Create a database with its properties under a page or team" });
export type CreateDatabaseInput = z.infer<typeof CreateDatabaseInput>;

export const CreateDatabaseOutput = z
  .object({ id: Id, page_id: Id, url: z.url(), schema: z.array(SchemaEntry), warnings: McpWarnings })
  .meta({ id: "McpCreateDatabaseOutput", description: "The new database, its page and its resulting schema" });
export type CreateDatabaseOutput = z.infer<typeof CreateDatabaseOutput>;

export const UpdateDatabaseSchemaInput = z
  .strictObject({
    database_id: Id,
    add: Ops(PropertySpec),
    rename: Ops(z.strictObject({ property: PropertyRef, name: z.string().min(1).max(100) })),
    remove: Ops(PropertyRef),
    add_options: Ops(z.strictObject({ property: PropertyRef, options: z.array(OptionSpec).min(1).max(200) })),
    update_options: Ops(z.strictObject({ property: PropertyRef, options: z.array(OptionUpdate).min(1).max(200) })).meta({
      description: "Rename, recolor or regroup existing options; rows keep their values",
    }),
    set_default: Ops(z.strictObject({ property: PropertyRef, option: PropertyRef })).meta({
      description: "Status only: the option new rows start on, by id or name",
    }),
    set_formula: Ops(z.strictObject({ property: PropertyRef, expression: FormulaSpec.shape.expression })),
    description: DatabaseDescription.optional(),
  })
  .meta({
    id: "McpUpdateDatabaseSchemaInput",
    description: "Add, rename or remove properties, add or change options, set the status default, change formulas and set the description",
  });
export type UpdateDatabaseSchemaInput = z.infer<typeof UpdateDatabaseSchemaInput>;

export const UpdateDatabaseSchemaOutput = z
  .object({ id: Id, schema: z.array(SchemaEntry), applied: z.array(z.string()) })
  .meta({ id: "McpUpdateDatabaseSchemaOutput", description: "The resulting schema and a line per applied change" });
export type UpdateDatabaseSchemaOutput = z.infer<typeof UpdateDatabaseSchemaOutput>;

const ViewName = z.string().min(1).max(100);

export const CreateViewInput = z
  .strictObject({
    database_id: Id,
    name: ViewName,
    type: ViewType,
    group_by: McpGroupBy.optional(),
    date_property: PropertyRef.optional(),
    filter: McpFilter.optional(),
    sorts: z.array(McpSort).max(20).optional(),
    ...viewSettingsShape,
  })
  .meta({ id: "McpCreateViewInput", description: "Create a table, board, calendar or list view of a database" });
export type CreateViewInput = z.infer<typeof CreateViewInput>;

export const CreateViewOutput = z
  .object({ id: Id, url: z.url() })
  .meta({ id: "McpCreateViewOutput", description: "The new view" });
export type CreateViewOutput = z.infer<typeof CreateViewOutput>;

export const UpdateViewInput = z
  .strictObject({
    view_id: Id,
    name: ViewName.optional(),
    filter: McpFilter.nullable().optional().meta({ description: "The new filter; null clears it" }),
    sorts: z.array(McpSort).max(20).optional(),
    group_by: McpGroupBy.nullable().optional().meta({ description: "The new grouping; null clears it (not on a board view)" }),
    date_property: PropertyRef.optional(),
    ...viewSettingsShape,
  })
  .meta({ id: "McpUpdateViewInput", description: "Change a view's name, filter, sorts, grouping, columns or quick filters; null clears the filter or grouping" });
export type UpdateViewInput = z.infer<typeof UpdateViewInput>;

export const UpdateViewOutput = z
  .object({ id: Id })
  .meta({ id: "McpUpdateViewOutput", description: "The updated view" });
export type UpdateViewOutput = z.infer<typeof UpdateViewOutput>;
