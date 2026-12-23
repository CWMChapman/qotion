import type {
  FilterGroup,
  FilterRule,
  FilterValue,
  McpFilter,
  McpViewEntry,
  PropertyDef,
  ViewConfig,
  ViewId,
} from "@tn/core/contracts";

// Stored view config → the view entry fetch returns. Properties and options are written by name when the name
// is unique (case-insensitive), else by id, so that create_view and update_view accept the entry back as input.

type Named = { id: string; name: string };
type View = { id: ViewId; name: string; config: ViewConfig };

function refOf(items: readonly Named[], id: string): string {
  const item = items.find((i) => i.id === id);
  if (item === undefined) return id;
  const lower = item.name.toLowerCase();
  return items.filter((i) => i.name.toLowerCase() === lower).length === 1 ? item.name : id;
}

function optionRef(prop: PropertyDef | undefined, optionId: string): string {
  if (prop?.type !== "select" && prop?.type !== "multi_select" && prop?.type !== "status") return optionId;
  return refOf(prop.config.options, optionId);
}

function valueOf(prop: PropertyDef | undefined, value: FilterValue): unknown {
  switch (value.type) {
    case "exact":
    case "relative":
    case "range":
      return value.value;
    case "option":
      return optionRef(prop, value.optionId);
    case "status_group":
      return value.groupId;
    case "user":
      return value.userId;
    case "me":
      return "me";
    case "row":
      return value.rowId;
    default:
      return assertNever(value);
  }
}

function assertNever(value: never): never {
  throw new Error(`unexpected filter value ${JSON.stringify(value)}`);
}

type Node = McpFilter["filters"][number];

function filterOf(defs: readonly PropertyDef[], group: FilterGroup): McpFilter {
  const nodeOf = (node: FilterRule | FilterGroup): Node => {
    if (node.type === "group") return filterOf(defs, node);
    const prop = defs.find((d) => d.id === node.propertyId);
    const value = node.value === undefined ? {} : { value: valueOf(prop, node.value) };
    return { property: refOf(defs, node.propertyId), operator: node.operator, ...value };
  };
  return { operator: group.operator, filters: group.filters.map(nodeOf) };
}

type BoardFields = Pick<McpViewEntry, "group_by" | "date_property" | "card_layout" | "card_size" | "card_preview" | "color_columns">;

function boardFields(defs: readonly PropertyDef[], config: ViewConfig): BoardFields {
  const { group, cardPreview } = config;
  const preview = cardPreview?.propertyId === undefined ? cardPreview : { type: cardPreview.type, property: refOf(defs, cardPreview.propertyId) };
  return {
    ...(group !== undefined ? { group_by: { property: refOf(defs, group.propertyId), hide_empty: group.hideEmpty, sort: group.sort } } : {}),
    ...(config.calendarBy !== undefined ? { date_property: refOf(defs, config.calendarBy) } : {}),
    ...(config.cardLayout !== undefined ? { card_layout: config.cardLayout } : {}),
    ...(config.cardSize !== undefined ? { card_size: config.cardSize } : {}),
    ...(preview !== undefined ? { card_preview: preview } : {}),
    ...(config.colorColumns !== undefined ? { color_columns: config.colorColumns } : {}),
  };
}

/** The full settings of one view, in the shape create_view and update_view take. */
export function toViewEntry(defs: readonly PropertyDef[], view: View): McpViewEntry {
  const { config } = view;
  const ref = (id: string): string => refOf(defs, id);
  return {
    id: view.id,
    name: view.name,
    type: config.type,
    ...(config.filter !== undefined ? { filter: filterOf(defs, config.filter) } : {}),
    sorts: config.sorts.map((s) => ({ property: ref(s.propertyId), direction: s.direction })),
    visible_properties: config.visible.map(ref),
    widths: Object.fromEntries(Object.entries(config.widths).map(([id, px]) => [ref(id), px])),
    quick_filters: config.quickFilters.map((q) => ({ property: ref(q.propertyId), operator: q.operator })),
    ...boardFields(defs, config),
  };
}
