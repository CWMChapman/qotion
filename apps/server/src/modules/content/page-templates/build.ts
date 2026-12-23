import { DocBlock, PageId, ViewId, validatePropertyValue, type CollectionId, type PageCover, type PropertyDef, type PropertyValue, type ViewConfig } from "@tn/core/contracts";
import { addDays, keysBetween, richTextFromPlain, type DayKey } from "@tn/core/domain";
import { known, mintIds, type DatabaseIds, type TemplateIds } from "./build-ids.ts";
import { buildProperties, buildView, optionOf } from "./build-schema.ts";
import type { BlockSpec, DatabaseSpec, PageSpec, PropertySpec, RowSpec, ValueSpec } from "./spec.ts";

// Spec → what the app stores, for one copy. Pure: ids and today are arguments.

export type BuiltRow = { id: PageId; title: string; icon: string | null; properties: Record<string, PropertyValue>; blocks: DocBlock[]; position: string };
export type BuiltDatabase = {
  id: CollectionId;
  /** The same id as `id`: a database is a page. */
  pageId: PageId;
  position: string;
  title: string;
  icon: string;
  description: string;
  properties: readonly { def: PropertyDef; position: string }[];
  views: readonly { config: ViewConfig; position: string }[];
  rows: readonly BuiltRow[];
};
export type BuiltPage = {
  id: PageId;
  title: string;
  icon: string;
  cover: PageCover | null;
  blocks: DocBlock[];
  databases: readonly BuiltDatabase[];
  children: readonly BuiltPage[];
  /** Among the subpages of its parent; the root's place is chosen when it is inserted. */
  position: string;
};

export type BuildOptions = { newId: () => string; today: DayKey };
type Ctx = BuildOptions & { ids: TemplateIds };

/** `keysBetween` paired with the items, first to last. */
function placed<T, U>(items: readonly T[], build: (item: T, position: string, index: number) => U): U[] {
  const keys = keysBetween(null, null, items.length);
  return items.map((item, index) => build(item, known(keys[index], "position"), index));
}

/** `**bold**` runs become styled text. */
export function inlineText(text: string) {
  return text
    .split(/(\*\*[^*]+\*\*)/)
    .filter((run) => run !== "")
    .map((run) => (run.startsWith("**") ? { type: "text", text: run.slice(2, -2), styles: { bold: true } } : { type: "text", text: run, styles: {} }));
}

type OnPage = Pick<BuiltPage, "databases" | "children">;
const NOTHING: OnPage = { databases: [], children: [] };

function blockBody(spec: BlockSpec, page: OnPage, ids: TemplateIds): object {
  switch (spec.type) {
    case "divider":
      return { type: "divider" };
    case "database": {
      const id = known(ids.get(spec.key), `database "${spec.key}"`).id;
      const built = known(page.databases.find((db) => db.id === id), `database "${spec.key}" on this page`);
      return { type: "databaseView", props: { databaseId: id, viewId: known(built.views[0], "view").config.id } };
    }
    case "page": {
      const { id } = known(page.children.find((child) => child.title === spec.title), `subpage "${spec.title}"`);
      return { type: "paragraph", content: [{ type: "pageMention", props: { pageId: id } }] };
    }
    case "heading":
      return { type: "heading", props: { level: spec.level }, content: inlineText(spec.text) };
    case "checkListItem":
      return { type: "checkListItem", props: { checked: spec.checked }, content: inlineText(spec.text) };
    case "callout":
      return { type: "callout", props: { icon: spec.icon, backgroundColor: spec.color }, content: inlineText(spec.text) };
    default:
      return { type: spec.type, content: inlineText(spec.text) };
  }
}

function buildBlocks(specs: readonly BlockSpec[], ctx: Ctx, page: OnPage = NOTHING): DocBlock[] {
  return specs.map((spec) => DocBlock.parse({ id: ctx.newId(), children: [], ...blockBody(spec, page, ctx.ids) }));
}

function textList(value: ValueSpec): readonly string[] {
  if (typeof value === "string") return [value];
  return Array.isArray(value) ? value.map(String) : [];
}

function rawValue(prop: PropertySpec, value: ValueSpec, { ctx, db }: { ctx: Ctx; db: DatabaseIds }): unknown {
  switch (prop.type) {
    case "title":
    case "text":
      return richTextFromPlain(String(value));
    case "select":
    case "status":
      return optionOf(db, prop.key, String(value));
    case "multi_select":
      return textList(value).map((name) => optionOf(db, prop.key, name));
    case "relation": {
      const target = known(ctx.ids.get(prop.to), `database "${prop.to}"`);
      return textList(value).map((key) => known(target.rowsByKey.get(key), `row "${key}" of "${prop.to}"`));
    }
    case "date":
      if (typeof value !== "object" || !("day" in value)) throw new Error(`page template: "${prop.key}" needs a day`);
      return { start: addDays(ctx.today, value.day), ...(value.end === undefined ? {} : { end: addDays(ctx.today, value.end) }) };
    default:
      return value;
  }
}

function buildRowValues(row: RowSpec, spec: DatabaseSpec, o: { ctx: Ctx; db: DatabaseIds; defs: readonly PropertyDef[] }): Record<string, PropertyValue> {
  const out: Record<string, PropertyValue> = {};
  const [title] = spec.properties;
  const values: Readonly<Record<string, ValueSpec>> = { ...row.values, [known(title, "title property").key]: row.title };
  for (const [key, value] of Object.entries(values)) {
    const index = spec.properties.findIndex((prop) => prop.key === key);
    const def = known(o.defs[index], `property "${key}"`);
    const checked = validatePropertyValue(def, rawValue(known(spec.properties[index], key), value, o));
    if (!checked.ok) throw new Error(`page template: "${row.title}" ${key}: ${checked.message}`);
    out[def.id] = checked.value;
  }
  return out;
}

type RowLinks = { rowId: PageId; relationId: string; targetId: PageId };

/** Links are written on one side of the spec; this lists them for the other side. */
function mirroredLinks(databases: readonly BuiltDatabase[]): RowLinks[] {
  return databases.flatMap((db) =>
    db.properties.flatMap(({ def }) => {
      if (def.type !== "relation" || def.config.pair === null) return [];
      const relationId = def.config.pair.propertyId;
      return db.rows.flatMap((row) => {
        const linked = row.properties[def.id];
        return (Array.isArray(linked) ? linked : []).flatMap((id) => (typeof id === "string" ? [{ rowId: PageId.parse(id), relationId, targetId: row.id }] : []));
      });
    }),
  );
}

function withMirroredLinks(databases: readonly BuiltDatabase[]): BuiltDatabase[] {
  const links = mirroredLinks(databases);
  return databases.map((db) => ({
    ...db,
    rows: db.rows.map((row) => {
      const properties = { ...row.properties };
      for (const link of links.filter((l) => l.rowId === row.id)) {
        const held = properties[link.relationId];
        const ids = Array.isArray(held) ? held.flatMap((id) => (typeof id === "string" ? [PageId.parse(id)] : [])) : [];
        if (!ids.includes(link.targetId)) properties[link.relationId] = [...ids, link.targetId];
      }
      return { ...row, properties };
    }),
  }));
}

function buildDatabase(spec: DatabaseSpec, position: string, ctx: Ctx): BuiltDatabase {
  const db = known(ctx.ids.get(spec.key), `database "${spec.key}"`);
  const defs = buildProperties(spec, ctx.ids);
  return {
    id: db.id,
    pageId: PageId.parse(db.id),
    position,
    title: spec.title,
    icon: spec.icon,
    description: spec.description ?? "",
    properties: placed(defs, (def, position) => ({ def, position })),
    views: placed(spec.views, (view, position) => ({ config: buildView(view, ViewId.parse(ctx.newId()), { spec, db }), position })),
    rows: placed(spec.rows, (row, position, index) => ({
      id: known(db.rowIds[index], "row"),
      title: row.title,
      icon: row.icon ?? null,
      properties: buildRowValues(row, spec, { ctx, db, defs }),
      blocks: buildBlocks(row.body ?? [], ctx),
      position,
    })),
  };
}

function buildPage(spec: PageSpec, position: string, ctx: Ctx): BuiltPage {
  // Subpages and databases are siblings in the tree: one run of positions, subpages first.
  const subpages = spec.children ?? [];
  const keys = keysBetween(null, null, subpages.length + (spec.databases ?? []).length);
  const keyAt = (index: number): string => known(keys[index], "position");
  const children = subpages.map((child, index) => buildPage(child, keyAt(index), ctx));
  const databases = withMirroredLinks((spec.databases ?? []).map((db, index) => buildDatabase(db, keyAt(subpages.length + index), ctx)));
  return {
    id: PageId.parse(ctx.newId()),
    title: spec.title,
    icon: spec.icon,
    cover: spec.cover === undefined ? null : { v: 1, kind: "gallery", id: spec.cover },
    blocks: buildBlocks(spec.blocks, ctx, { databases, children }),
    databases,
    children,
    position,
  };
}

/** One copy of a template: every id is new and nothing points outside the copy. */
export function buildTemplate(page: PageSpec, options: BuildOptions): BuiltPage {
  return buildPage(page, "a0", { ...options, ids: mintIds(page, options.newId) });
}
