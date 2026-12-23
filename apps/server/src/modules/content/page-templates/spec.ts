import type { NumberFormat, OptionColor, RelativeRange, RollupFunction, StatusGroupId, ViewCalculation } from "@tn/core/contracts";

// How a built-in page template is written. A spec names things by local keys (databases, properties, rows) and
// option names; `build.ts` turns it into the shapes the app stores today, with new ids. A change of a stored
// format is made once in the build, never in the catalog.

/** A date-only value in days from the day the template is applied. */
export type DaySpec = { day: number; end?: number };

type OptionSpec = readonly [name: string, color: OptionColor];
type StatusOptionSpec = readonly [name: string, color: OptionColor, group: StatusGroupId];

type PropertyShape =
  | { type: "title" | "text" | "date" | "url" | "checkbox" }
  | { type: "number"; format?: NumberFormat }
  | { type: "select" | "multi_select"; options: readonly OptionSpec[] }
  | { type: "status"; options: readonly StatusOptionSpec[] }
  /** `prop("key")` names a property of the same database by its key. */
  | { type: "formula"; expression: string }
  /** `pair` is the key of the property on the other side; both sides name each other. */
  | { type: "relation"; to: string; pair: string; one?: boolean }
  | { type: "rollup"; relation: string; target: string; fn: RollupFunction; format?: NumberFormat };

export type PropertySpec = PropertyShape & { key: string; name: string };

export type FilterSpec =
  | { prop: string; is: string | boolean }
  | { prop: string; isNot: string }
  | { prop: string; statusGroup: StatusGroupId }
  | { prop: string; within: RelativeRange }
  | { any: readonly FilterSpec[] };

export type ViewSpec = {
  name: string;
  type: "table" | "board" | "calendar" | "list";
  /** Property keys, in column order. */
  show: readonly string[];
  widths?: Readonly<Record<string, number>>;
  calculate?: Readonly<Record<string, ViewCalculation>>;
  /** All of these must match. */
  filter?: readonly FilterSpec[];
  sort?: readonly (readonly [prop: string, direction: "ascending" | "descending"])[];
  groupBy?: string;
  dateBy?: string;
};

/** Text and option values by property type: option names, row keys for a relation, `DaySpec` for a date. */
export type ValueSpec = string | number | boolean | readonly string[] | DaySpec;

export type RowSpec = {
  /** Needed only when another database links to the row. */
  key?: string;
  title: string;
  icon?: string;
  values?: Readonly<Record<string, ValueSpec>>;
  body?: readonly BlockSpec[];
};

export type DatabaseSpec = {
  /** Unique in the whole template, subpages included. */
  key: string;
  title: string;
  icon: string;
  description?: string;
  /** The first property is the title. */
  properties: readonly PropertySpec[];
  views: readonly ViewSpec[];
  rows: readonly RowSpec[];
};

/** `**bold**` is the only markup of `text`. */
export type BlockSpec =
  | { type: "heading"; level: 1 | 2 | 3; text: string }
  | { type: "paragraph" | "bulletListItem" | "numberedListItem" | "quote"; text: string }
  | { type: "checkListItem"; text: string; checked: boolean }
  | { type: "callout"; icon: string; color: Exclude<OptionColor, "default">; text: string }
  | { type: "divider" }
  /** Shows a database of this page, by its key. */
  | { type: "database"; key: string }
  /** A link to a subpage of this page, by its title. */
  | { type: "page"; title: string };

export type PageSpec = {
  title: string;
  icon: string;
  cover?: string;
  blocks: readonly BlockSpec[];
  databases?: readonly DatabaseSpec[];
  children?: readonly PageSpec[];
};

export type TemplateSpec = {
  /** Permanent: clients and activity rows name it. */
  id: string;
  /** Raise it when the content changes. */
  version: number;
  description: string;
  category: "Work" | "Personal";
  page: PageSpec & { cover: string };
};

export const h2 = (text: string): BlockSpec => ({ type: "heading", level: 2, text });
export const h3 = (text: string): BlockSpec => ({ type: "heading", level: 3, text });
export const p = (text: string): BlockSpec => ({ type: "paragraph", text });
export const bullet = (text: string): BlockSpec => ({ type: "bulletListItem", text });
export const step = (text: string): BlockSpec => ({ type: "numberedListItem", text });
export const todo = (text: string, checked = false): BlockSpec => ({ type: "checkListItem", text, checked });
export const divider: BlockSpec = { type: "divider" };
export const database = (key: string): BlockSpec => ({ type: "database", key });
export const subpage = (title: string): BlockSpec => ({ type: "page", title });
export const day = (offset: number, end?: number): DaySpec => (end === undefined ? { day: offset } : { day: offset, end });
export function callout(icon: string, color: Exclude<OptionColor, "default">, text: string): BlockSpec {
  return { type: "callout", icon, color, text };
}
