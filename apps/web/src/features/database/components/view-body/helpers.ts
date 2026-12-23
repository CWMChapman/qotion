// Shared helpers of the view renderers: query context, new-row defaults and visible card properties.
import type { PropertyDefParsed, RowProps, ViewConfigParsed } from "@tn/core/contracts";
import { type Group, type QueryContext, type QueryRow, type QuickFilterState, type Schema, defaultsFromFilter, getValue, isEmptyValue, plainText, quickFiltersToGroup, statusDefaults } from "@tn/core/domain";
import { queryContext } from "../../queryContext.ts";

/** The shared query context (viewer and member names included), with weeks starting Sunday (the calendar grid's layout). */
export function currentQueryContext(): QueryContext {
  return { ...queryContext(), weekStart: 0 };
}

/** Values a new row takes from the view's filter and selected quick values, then `extra` (a group value or a calendar day). Status defaults are not among them: a template's value beats those. */
export function newRowProps(view: { config: ViewConfigParsed; schema: Schema; ctx: QueryContext }, extra: RowProps = {}, quick: QuickFilterState = {}): RowProps {
  const under = statusDefaults(view.schema.values());
  const selected = quickFiltersToGroup(view.config.quickFilters, quick);
  const filters = view.config.filter === undefined ? [selected] : [view.config.filter, selected];
  const defaults = defaultsFromFilter({ type: "group", operator: "and", filters }, view.schema, { ...view.ctx, under, over: extra });
  const props: RowProps = { ...defaults, ...extra };
  // A filter or view can still name a deleted property; the server rejects such a key.
  const known = new Set<string>(view.schema.keys());
  return Object.fromEntries(Object.entries(props).filter(([id]) => known.has(id)));
}

/** The value a row added to `group` starts with: none for the "no value" group or an ungrouped view. */
export function groupExtra(group: Group | undefined, propId: string | undefined): RowProps {
  return group === undefined || group.key === "__empty" || propId === undefined ? {} : { [propId]: group.value ?? null };
}

/** The card properties that have a value (checkboxes always show), in view order. */
export function visibleCardProps(row: QueryRow, cardProps: PropertyDefParsed[], schema: Schema): PropertyDefParsed[] {
  return cardProps.filter((p) => p.type === "checkbox" || !isEmptyValue(p, getValue(row, p.id, schema)));
}

/** A row's title as plain text (the title property's rich text), or "" when it has none. */
export function rowTitle(row: QueryRow, schema: Schema): string {
  const titleId = [...schema.values()].find((p) => p.type === "title")?.id;
  const raw = titleId === undefined ? undefined : row.props[titleId];
  return Array.isArray(raw) ? plainText(raw) : "";
}
