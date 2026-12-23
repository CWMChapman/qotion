import {
  type CreateViewInput,
  type McpGroupBy,
  type McpQuickFilter,
  type PropertyDef,
  type PropertyId,
  type QuickFilter,
  Uuid,
  type ViewConfig,
} from "@tn/core/contracts";
import { AppError } from "../../errors.ts";
import { resolveProperty } from "../refs.ts";

// Agent view settings (names or ids) → stored view config members. Shared by create_view and update_view.
// Only members the agent gave are returned, so update_view keeps the others.

type Settings = Pick<
  CreateViewInput,
  "group_by" | "date_property" | "visible_properties" | "widths" | "quick_filters" | "card_layout" | "card_size" | "card_preview" | "color_columns"
>;
type GroupConfig = NonNullable<ViewConfig["group"]>;
type Members = Partial<Pick<ViewConfig, "group" | "calendarBy" | "visible" | "widths" | "quickFilters" | "cardLayout" | "cardSize" | "cardPreview" | "colorColumns">>;

const fail = (message: string): AppError => new AppError("VALIDATION_FAILED", message);

/** `group_by` as a name/id or `{ property, hide_empty, sort }`; unset fields keep the current group's values. */
export function resolveGroupBy(defs: readonly PropertyDef[], groupBy: McpGroupBy, current?: GroupConfig): GroupConfig {
  const spec = typeof groupBy === "string" ? { property: groupBy } : groupBy;
  const prop = resolveProperty(defs, spec.property);
  if (prop.type !== "select" && prop.type !== "status") {
    throw fail(`${prop.name}: group_by requires a select or status property`);
  }
  const kept = current ?? { hideEmpty: false, sort: "manual" as const };
  const order = current?.propertyId === prop.id ? current.order : undefined;
  return {
    propertyId: prop.id,
    hideEmpty: spec.hide_empty ?? kept.hideEmpty,
    sort: spec.sort ?? kept.sort,
    ...(order !== undefined ? { order } : {}),
  };
}

function resolveDateProperty(defs: readonly PropertyDef[], ref: string): PropertyId {
  const prop = resolveProperty(defs, ref);
  if (prop.type !== "date") throw fail(`${prop.name}: date_property requires a date property`);
  return prop.id;
}

/** Ids of the refs in order; naming one property twice is an error. */
function resolveDistinct(defs: readonly PropertyDef[], refs: readonly string[], where: string): PropertyDef[] {
  const seen = new Set<PropertyId>();
  return refs.map((ref) => {
    const prop = resolveProperty(defs, ref);
    if (seen.has(prop.id)) throw fail(`${where}: ${prop.name} is listed twice`);
    seen.add(prop.id);
    return prop;
  });
}

function resolveWidths(defs: readonly PropertyDef[], widths: Record<string, number>): ViewConfig["widths"] {
  const entries = Object.entries(widths);
  const props = resolveDistinct(defs, entries.map(([ref]) => ref), "widths");
  return Object.fromEntries(props.map((prop, i) => [prop.id, entries[i]?.[1] ?? 0]));
}

function quickFilterFits(prop: PropertyDef, operator: McpQuickFilter["operator"]): boolean {
  if (operator === "status_is_group") return prop.type === "status";
  return prop.type === "select" || prop.type === "multi_select";
}

/** A quick filter already on the view keeps its id; new ones get a fresh id. */
function resolveQuickFilters(
  defs: readonly PropertyDef[],
  list: readonly McpQuickFilter[],
  { current, newId }: { current: readonly QuickFilter[]; newId: () => string },
): QuickFilter[] {
  const props = resolveDistinct(defs, list.map((q) => q.property), "quick_filters");
  return props.map((prop, i) => {
    const operator = list[i]?.operator ?? "enum_is";
    if (!quickFilterFits(prop, operator)) {
      const needs = operator === "status_is_group" ? "a status" : "a select or multi-select";
      throw fail(`${prop.name}: quick filter ${operator} requires ${needs} property, not ${prop.type}`);
    }
    const kept = current.find((q) => q.propertyId === prop.id && q.operator === operator);
    return { id: kept?.id ?? Uuid.parse(newId()), propertyId: prop.id, operator };
  });
}

function resolveCardPreview(defs: readonly PropertyDef[], preview: NonNullable<Settings["card_preview"]>): ViewConfig["cardPreview"] {
  if (preview.type !== "property") {
    if (preview.property !== undefined) throw fail(`card_preview: property is only allowed with type property`);
    return { type: preview.type };
  }
  if (preview.property === undefined) throw fail(`card_preview: type property needs a files property`);
  const prop = resolveProperty(defs, preview.property);
  if (prop.type !== "files") throw fail(`${prop.name}: card_preview requires a files property`);
  return { type: "property", propertyId: prop.id };
}

type Env = { current?: ViewConfig; newId: () => string };

function columnMembers(defs: readonly PropertyDef[], input: Settings, { current, newId }: Env): Members {
  const out: Members = {};
  if (input.visible_properties !== undefined) {
    out.visible = resolveDistinct(defs, input.visible_properties, "visible_properties").map((p) => p.id);
  }
  if (input.widths !== undefined) out.widths = resolveWidths(defs, input.widths);
  if (input.quick_filters !== undefined) {
    out.quickFilters = resolveQuickFilters(defs, input.quick_filters, { current: current?.quickFilters ?? [], newId });
  }
  return out;
}

function layoutMembers(defs: readonly PropertyDef[], input: Settings, current: ViewConfig | undefined): Members {
  const out: Members = {};
  if (input.group_by !== undefined) out.group = resolveGroupBy(defs, input.group_by, current?.group);
  if (input.date_property !== undefined) out.calendarBy = resolveDateProperty(defs, input.date_property);
  if (input.card_layout !== undefined) out.cardLayout = input.card_layout;
  if (input.card_size !== undefined) out.cardSize = input.card_size;
  if (input.card_preview !== undefined) out.cardPreview = resolveCardPreview(defs, input.card_preview);
  if (input.color_columns !== undefined) out.colorColumns = input.color_columns;
  return out;
}

/** The stored members the agent set; `current` is the view being updated (absent on create). */
export function resolveViewSettings(defs: readonly PropertyDef[], input: Settings, env: Env): Members {
  return { ...columnMembers(defs, input, env), ...layoutMembers(defs, input, env.current) };
}
