import { PropertyDef, ViewConfig, type FilterRule, type FilterGroup, type OptionId, type PropertyId, type StatusGroupId, type ViewId } from "@tn/core/contracts";
import { formulaFromDisplay } from "@tn/core/domain";
import { known, type DatabaseIds, type TemplateIds } from "./build-ids.ts";
import type { DatabaseSpec, FilterSpec, PropertySpec, ViewSpec } from "./spec.ts";

const GROUP_NAMES: Readonly<Record<StatusGroupId, string>> = { to_do: "To-do", in_progress: "In progress", complete: "Complete" };

const propertyOf = (db: DatabaseIds, key: string) => known(db.properties.get(key), `property "${key}"`);
export const optionOf = (db: DatabaseIds, key: string, name: string): OptionId => known(propertyOf(db, key).options.get(name), `option "${name}" of "${key}"`);

function statusConfig(spec: Extract<PropertySpec, { type: "status" }>, db: DatabaseIds) {
  const id = (name: string): OptionId => optionOf(db, spec.key, name);
  const groups = (["to_do", "in_progress", "complete"] as const).map((group) => ({
    id: group,
    name: GROUP_NAMES[group],
    optionIds: spec.options.filter((option) => option[2] === group).map(([name]) => id(name)),
  }));
  const [first] = spec.options;
  return {
    options: spec.options.map(([name, color]) => ({ id: id(name), name, color })),
    groups,
    ...(first === undefined ? {} : { defaultOptionId: id(first[0]) }),
  };
}

function configOf(spec: PropertySpec, db: DatabaseIds, all: TemplateIds): unknown {
  switch (spec.type) {
    case "number":
      return { format: spec.format ?? "number" };
    case "select":
    case "multi_select":
      return { options: spec.options.map(([name, color]) => ({ id: optionOf(db, spec.key, name), name, color })) };
    case "status":
      return statusConfig(spec, db);
    case "formula":
      return { formulaVersion: 1, expression: formulaFromDisplay(spec.expression, (key) => db.properties.get(key)?.id) };
    case "relation": {
      const target = known(all.get(spec.to), `database "${spec.to}"`);
      return { targetCollectionId: target.id, limit: spec.one === true ? "one" : "no_limit", pair: { propertyId: propertyOf(target, spec.pair).id } };
    }
    default:
      return {};
  }
}

/** A rollup reads a property of the database its relation links, so it needs the specs, not only the ids. */
function rollupConfig(spec: Extract<PropertySpec, { type: "rollup" }>, o: { spec: DatabaseSpec; ids: TemplateIds; db: DatabaseIds }): unknown {
  const relation = o.spec.properties.find((prop) => prop.key === spec.relation);
  const target = known(relation?.type === "relation" ? o.ids.get(relation.to) : undefined, `relation "${spec.relation}"`);
  return {
    rollupVersion: 1,
    relationPropertyId: propertyOf(o.db, spec.relation).id,
    targetPropertyId: propertyOf(target, spec.target).id,
    function: spec.fn,
    ...(spec.format === undefined ? {} : { numberFormat: spec.format }),
  };
}

export function buildProperties(spec: DatabaseSpec, ids: TemplateIds): PropertyDef[] {
  const db = known(ids.get(spec.key), `database "${spec.key}"`);
  return spec.properties.map((prop) =>
    PropertyDef.parse({
      v: 1,
      id: propertyOf(db, prop.key).id,
      name: prop.name,
      type: prop.type,
      config: prop.type === "rollup" ? rollupConfig(prop, { spec, ids, db }) : configOf(prop, db, ids),
    }),
  );
}

type FilterCtx = { spec: DatabaseSpec; db: DatabaseIds };

function valueRule(rule: { prop: string; is?: string | boolean; isNot?: string }, { spec, db }: FilterCtx): FilterRule {
  const propertyId = propertyOf(db, rule.prop).id;
  if (typeof rule.is === "boolean") return { type: "property", propertyId, operator: "checkbox_is", value: { type: "exact", value: rule.is } };
  const status = spec.properties.find((prop) => prop.key === rule.prop)?.type === "status";
  const operator = rule.is === undefined ? (status ? "status_is_not" : "enum_is_not") : status ? "status_is" : "enum_is";
  return { type: "property", propertyId, operator, value: { type: "option", optionId: optionOf(db, rule.prop, rule.is ?? rule.isNot ?? "") } };
}

function filterNode(rule: FilterSpec, ctx: FilterCtx): FilterRule | FilterGroup {
  if ("any" in rule) return { type: "group", operator: "or", filters: rule.any.map((inner) => filterNode(inner, ctx)) };
  const propertyId = propertyOf(ctx.db, rule.prop).id;
  if ("statusGroup" in rule) return { type: "property", propertyId, operator: "status_is_group", value: { type: "status_group", groupId: rule.statusGroup } };
  if ("within" in rule) return { type: "property", propertyId, operator: "date_is_within", value: { type: "range", value: rule.within } };
  return valueRule(rule, ctx);
}

function byId<T>(entries: Readonly<Record<string, T>>, idOf: (key: string) => PropertyId): Record<string, T> {
  return Object.fromEntries(Object.entries(entries).map(([key, value]) => [idOf(key), value]));
}

export function buildView(view: ViewSpec, viewId: ViewId, o: { spec: DatabaseSpec; db: DatabaseIds }): ViewConfig {
  const idOf = (key: string): PropertyId => propertyOf(o.db, key).id;
  return ViewConfig.parse({
    v: 1,
    id: viewId,
    name: view.name,
    type: view.type,
    visible: view.show.map(idOf),
    widths: byId(view.widths ?? {}, idOf),
    sorts: (view.sort ?? []).map(([key, direction]) => ({ propertyId: idOf(key), direction })),
    quickFilters: [],
    ...(view.calculate === undefined ? {} : { calculations: byId(view.calculate, idOf) }),
    ...(view.filter === undefined ? {} : { filter: { type: "group", operator: "and", filters: view.filter.map((rule) => filterNode(rule, o)) } }),
    ...(view.groupBy === undefined ? {} : { group: { propertyId: idOf(view.groupBy), hideEmpty: false, sort: "manual" } }),
    ...(view.dateBy === undefined ? {} : { calendarBy: idOf(view.dateBy) }),
    ...(view.type === "board" ? { cardPreview: { type: "none" }, colorColumns: true, cardSize: "medium" } : {}),
  });
}
