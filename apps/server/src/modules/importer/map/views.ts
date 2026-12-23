// Notion view (name-keyed, schema.json shape) -> ViewConfig v1 (id-keyed).
// Anything that cannot be mapped is dropped and reported in `unsupported`; the view is still created.
import {
  FilterGroup,
  FilterGroupOperator,
  FilterOperator,
  type NotionView,
  RelativeDay,
  RelativeRange,
  ViewConfig,
  ViewType,
  parseViewConfig,
} from "@tn/core/contracts";

export interface ViewIds {
  propertyId(name: string): string | undefined;
  optionId(propertyName: string, optionName: string): string | undefined;
}

export type UnsupportedKind =
  | "view"
  | "visible"
  | "width"
  | "sort"
  | "group"
  | "filter"
  | "quickFilter"
  | "calendarBy"
  | "cardLayout"
  | "cardPreview"
  | "cardSize";

export interface UnsupportedItem {
  kind: UnsupportedKind;
  ref: string;
  reason: string;
}

export interface MappedView {
  config: ViewConfig;
  unsupported: UnsupportedItem[];
}

interface Ctx {
  ids: ViewIds;
  newId: () => string;
  unsupported: UnsupportedItem[];
}

type Obj = Record<string, unknown>;
type Result<T> = { ok: true; value: T } | { ok: false; reason: string };

const SORT_DIRECTIONS = ["ascending", "descending"] as const;
const GROUP_SORTS = ["ascending", "descending", "manual"] as const;
// Notion's "list" card layout is our "default".
const CARD_LAYOUTS = { compact: "compact", default: "default", list: "default" } as const;
const CARD_SIZES = ["small", "medium", "large"] as const;
const COVER_TYPES = ["none", "page_content", "page_cover", "property"] as const;
// Notion lets a view be unnamed; it then shows its layout's name.
const TYPE_LABELS: Readonly<Record<ViewType, string>> = { table: "Table", board: "Board", calendar: "Calendar", list: "List" };
const QUICK_FILTER_OPERATORS = ["enum_is", "status_is_group"] as const;
const OPTION_OPERATORS: readonly string[] = ["enum_is", "enum_is_not", "status_is", "status_is_not"];
const MAX_NAME = 100;
const MIN_WIDTH = 32;
const MAX_WIDTH = 2000;

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const fail = (reason: string): Result<never> => ({ ok: false, reason });
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const oneOf = <T extends string>(values: readonly T[], v: unknown): T | undefined => values.find((x) => x === v);
const note = (ctx: Ctx, item: UnsupportedItem): void => {
  ctx.unsupported.push(item);
};

function mapPropertyIds(names: string[], ctx: Ctx): string[] {
  const out: string[] = [];
  for (const name of names) {
    const id = ctx.ids.propertyId(name);
    if (id === undefined) note(ctx, { kind: "visible", ref: name, reason: "unknown property" });
    else out.push(id);
  }
  return out;
}

function mapWidths(widths: Record<string, number>, ctx: Ctx): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [name, width] of Object.entries(widths)) {
    const id = ctx.ids.propertyId(name);
    if (id === undefined) note(ctx, { kind: "width", ref: name, reason: "unknown property" });
    else if (!Number.isInteger(width) || width < MIN_WIDTH || width > MAX_WIDTH) {
      note(ctx, { kind: "width", ref: name, reason: "width out of range" });
    } else out[id] = width;
  }
  return out;
}

function mapSorts(sorts: Obj[], ctx: Ctx): Obj[] {
  const out: Obj[] = [];
  for (const sort of sorts) {
    const name = str(sort["property"]) ?? "";
    const propertyId = ctx.ids.propertyId(name);
    const direction = oneOf(SORT_DIRECTIONS, sort["direction"]);
    if (propertyId === undefined || direction === undefined) {
      note(ctx, { kind: "sort", ref: name, reason: "unknown property or direction" });
    } else out.push({ propertyId, direction });
  }
  return out;
}

function mapQuickFilters(items: Obj[], ctx: Ctx): Obj[] {
  const out: Obj[] = [];
  for (const item of items) {
    const name = str(item["property"]) ?? "";
    const propertyId = ctx.ids.propertyId(name);
    const operator = oneOf(QUICK_FILTER_OPERATORS, item["operator"]);
    if (propertyId === undefined || operator === undefined) {
      note(ctx, { kind: "quickFilter", ref: name, reason: "unknown property or operator" });
    } else out.push({ id: ctx.newId(), propertyId, operator });
  }
  return out;
}

function mapGroupBy(g: Obj, ctx: Ctx): Obj | undefined {
  const name = str(g["property"]) ?? "";
  const propertyId = ctx.ids.propertyId(name);
  const sort = oneOf(GROUP_SORTS, g["sort"]);
  const hideEmpty = g["hideEmpty"];
  if (propertyId === undefined || sort === undefined || typeof hideEmpty !== "boolean") {
    note(ctx, { kind: "group", ref: name, reason: "unknown property, sort or hideEmpty" });
    return undefined;
  }
  return { propertyId, hideEmpty, sort };
}

function optionValue(propertyName: string, optionName: string, ctx: Ctx): Result<Obj> {
  const optionId = ctx.ids.optionId(propertyName, optionName);
  return optionId === undefined ? fail(`unknown option "${optionName}" on "${propertyName}"`) : ok({ type: "option", optionId });
}

interface Target {
  name: string;
  operator: string;
}

function mapDay(value: unknown): Result<Obj> {
  const day = oneOf(RelativeDay.options, value);
  return day === undefined ? fail("unsupported relative day") : ok({ type: "relative", value: day });
}

function mapRange(value: unknown): Result<Obj> {
  const range = oneOf(RelativeRange.options, value);
  return range === undefined ? fail("unsupported range") : ok({ type: "range", value: range });
}

function mapExact(value: unknown, target: Target, ctx: Ctx): Result<Obj> {
  if (typeof value === "string" && OPTION_OPERATORS.includes(target.operator)) return optionValue(target.name, value, ctx);
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return ok({ type: "exact", value });
  return fail("unsupported exact value");
}

function mapTypedValue(raw: Obj, target: Target, ctx: Ctx): Result<Obj> {
  const value = raw["value"];
  switch (str(raw["type"])) {
    case "me":
      return ok({ type: "me" });
    case "relative":
      return mapDay(value);
    case "range":
      return mapRange(value);
    case "exact":
      return mapExact(value, target, ctx);
    case "is_option":
      return typeof value === "string" ? optionValue(target.name, value, ctx) : fail("is_option needs a name");
    case "is_group":
      return typeof value === "string" ? ok({ type: "status_group", groupId: value }) : fail("is_group needs a group id");
    default:
      return fail("unsupported filter value type");
  }
}

function mapValue(raw: unknown, target: Target, ctx: Ctx): Result<Obj | undefined> {
  if (raw === undefined) return ok(undefined);
  if (!isObj(raw)) return fail("filter value is not an object");
  return mapTypedValue(raw, target, ctx);
}

function mapRule(raw: Obj, ctx: Ctx): Result<Obj> {
  const name = str(raw["property"]);
  const operator = oneOf(FilterOperator.options, raw["operator"]);
  if (raw["type"] !== "property" || name === undefined || operator === undefined) return fail("malformed rule");
  const propertyId = ctx.ids.propertyId(name);
  if (propertyId === undefined) return fail(`unknown property "${name}"`);
  const value = mapValue(raw["value"], { name, operator }, ctx);
  if (!value.ok) return value;
  return ok({ type: "property", propertyId, operator, ...(value.value === undefined ? {} : { value: value.value }) });
}

function mapNode(raw: unknown, ctx: Ctx): Result<Obj> {
  if (!isObj(raw)) return fail("filter node is not an object");
  // A source marks what it could not translate, so the whole filter is dropped with its reason.
  if (raw["type"] === "unsupported") return fail(str(raw["reason"]) ?? "unsupported filter");
  if (raw["type"] !== "group") return mapRule(raw, ctx);
  const operator = oneOf(FilterGroupOperator.options, raw["operator"]);
  const children = raw["filters"];
  if (operator === undefined || !Array.isArray(children)) return fail("malformed group");
  const filters: Obj[] = [];
  for (const child of children) {
    const mapped = mapNode(child, ctx);
    if (!mapped.ok) return mapped;
    filters.push(mapped.value);
  }
  return ok({ type: "group", operator, filters });
}

// A filter that cannot be mapped (or breaks the depth/rule caps) is dropped as a whole, never partly kept.
function mapFilter(raw: unknown, ctx: Ctx): Obj | undefined {
  const mapped = mapNode(raw, ctx);
  const parsed = mapped.ok ? FilterGroup.safeParse(mapped.value) : undefined;
  if (parsed?.success) return parsed.data;
  const reason = mapped.ok ? (parsed?.error.issues[0]?.message ?? "invalid filter") : mapped.reason;
  note(ctx, { kind: "filter", ref: "filter", reason });
  return undefined;
}

function mapCover(cover: NonNullable<NotionView["cover"]>, ctx: Ctx): Obj | undefined {
  const type = oneOf(COVER_TYPES, cover.type);
  if (type === undefined) {
    note(ctx, { kind: "cardPreview", ref: cover.type, reason: "unknown card preview" });
    return undefined;
  }
  if (type !== "property") return { type };
  const propertyId = ctx.ids.propertyId(cover.property ?? "");
  if (propertyId === undefined) {
    note(ctx, { kind: "cardPreview", ref: cover.property ?? "", reason: "unknown property" });
    return undefined;
  }
  return { type, propertyId };
}

function mapCard(view: NotionView, ctx: Ctx): Obj {
  const out: Obj = {};
  if (view.cardLayout !== undefined) {
    const known = oneOf(["compact", "default", "list"] as const, view.cardLayout);
    if (known === undefined) note(ctx, { kind: "cardLayout", ref: view.cardLayout, reason: "unknown card layout" });
    else out["cardLayout"] = CARD_LAYOUTS[known];
  }
  if (view.type !== "board") return out;
  const cardPreview = view.cover === undefined ? undefined : mapCover(view.cover, ctx);
  if (cardPreview !== undefined) out["cardPreview"] = cardPreview;
  if (view.coverSize !== undefined) {
    const cardSize = oneOf(CARD_SIZES, view.coverSize);
    if (cardSize === undefined) note(ctx, { kind: "cardSize", ref: view.coverSize, reason: "unknown card size" });
    else out["cardSize"] = cardSize;
  }
  // Notion's default; its API does not expose the setting.
  out["colorColumns"] = view.colorColumns ?? true;
  return out;
}

// Group, calendar and card settings: each optional member is kept, or reported and left out.
function mapLayout(view: NotionView, ctx: Ctx): Obj {
  const out: Obj = mapCard(view, ctx);
  if (view.groupBy !== undefined) {
    const group = mapGroupBy(view.groupBy, ctx);
    if (group !== undefined) out["group"] = group;
    if (group !== undefined && view.groupBy["groupBy"] === "group") {
      note(ctx, { kind: "group", ref: str(view.groupBy["property"]) ?? "", reason: "status groups shown as options" });
    }
  }
  if (view.calendarBy !== undefined) {
    const calendarBy = ctx.ids.propertyId(view.calendarBy);
    if (calendarBy === undefined) note(ctx, { kind: "calendarBy", ref: view.calendarBy, reason: "unknown property" });
    else out["calendarBy"] = calendarBy;
  }
  return out;
}

/** A view of a type we do not have (gallery, timeline, ...): the report entry, so the caller skips it. */
export function unsupportedViewType(view: NotionView): UnsupportedItem | null {
  if (ViewType.safeParse(view.type).success) return null;
  return { kind: "view", ref: view.name || view.type, reason: `Notion view type ${view.type} is not supported` };
}

export function mapView(view: NotionView, ids: ViewIds, newId: () => string): MappedView {
  const ctx: Ctx = { ids, newId, unsupported: [] };
  const type = ViewType.parse(view.type);
  const fullName = view.name.trim() === "" ? TYPE_LABELS[type] : view.name;
  const name = fullName.slice(0, MAX_NAME);
  if (name.length !== fullName.length) note(ctx, { kind: "view", ref: fullName, reason: "name truncated" });
  const raw: Obj = {
    v: 1,
    id: newId(),
    name,
    type,
    visible: mapPropertyIds(view.visible ?? [], ctx),
    widths: mapWidths(view.widths ?? {}, ctx),
    sorts: mapSorts(view.sorts ?? [], ctx),
    quickFilters: mapQuickFilters(view.quickFilters ?? [], ctx),
    ...mapLayout(view, ctx),
  };
  if (view.filter !== undefined) {
    const filter = mapFilter(view.filter, ctx);
    if (filter !== undefined) raw["filter"] = filter;
  }
  parseViewConfig(raw);
  return { config: ViewConfig.parse(raw), unsupported: ctx.unsupported };
}
