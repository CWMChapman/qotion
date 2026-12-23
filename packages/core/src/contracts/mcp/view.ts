import { z } from "zod";
import { QuickFilter } from "../stored/filter.ts";
import { CardPreviewType, CardSize } from "../stored/view-config-board.ts";
import { CardLayout, GroupSort, Width } from "../stored/view-config-tolerant.ts";
import { ViewType } from "../stored/view-config.ts";
import { Id, McpFilter, McpSort, PropertyRef } from "./common.ts";

// View settings shared by create_view and update_view, and the full view entry fetch returns. Properties are
// named by id or name; fetch writes names where they are unique, so a fetched view can be sent back as input.

const QuickFilterOperator = QuickFilter.shape.operator;

export const McpGroupBy = z.union([
  PropertyRef,
  z.strictObject({
    property: PropertyRef,
    hide_empty: z.boolean().optional(),
    sort: GroupSort.optional().meta({ description: "Column order: manual (option order), ascending or descending" }),
  }),
]).meta({ id: "McpGroupBy", description: "A property name or id, or {property, hide_empty, sort}" });
export type McpGroupBy = z.infer<typeof McpGroupBy>;

export const McpQuickFilter = z.strictObject({
  property: PropertyRef,
  operator: QuickFilterOperator.meta({ description: "enum_is for select and multi-select, status_is_group for status" }),
}).meta({ id: "McpQuickFilter", description: "A quick filter chip on a view's toolbar" });
export type McpQuickFilter = z.infer<typeof McpQuickFilter>;

export const McpCardPreview = z.strictObject({
  type: CardPreviewType,
  property: PropertyRef.optional().meta({ description: "The files property shown; only with type property" }),
});

/** Optional input members of create_view and update_view (besides filter, sorts, group_by and date_property). */
export const viewSettingsShape = {
  visible_properties: z.array(PropertyRef).max(200).optional().meta({ description: "Shown properties in order; others are hidden" }),
  widths: z.record(PropertyRef, Width).optional().meta({ description: "Column widths in px (32 to 2000) by property" }),
  quick_filters: z.array(McpQuickFilter).max(20).optional(),
  card_layout: CardLayout.optional(),
  card_size: CardSize.optional(),
  card_preview: McpCardPreview.optional(),
  color_columns: z.boolean().optional(),
};

export const McpViewEntry = z.object({
  id: Id,
  name: z.string(),
  type: ViewType,
  filter: McpFilter.optional(),
  sorts: z.array(McpSort).optional(),
  group_by: z.object({ property: PropertyRef, hide_empty: z.boolean(), sort: GroupSort }).optional(),
  date_property: PropertyRef.optional(),
  ...viewSettingsShape,
}).meta({ id: "McpViewEntry", description: "A view of a database with its full configuration, by property name" });
export type McpViewEntry = z.infer<typeof McpViewEntry>;
