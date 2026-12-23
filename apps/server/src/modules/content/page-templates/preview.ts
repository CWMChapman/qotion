import {
  PageId,
  type DocBlock,
  type OptionColor,
  type PageTemplateBlock,
  type PageTemplateChip,
  type PageTemplateLayout,
  type PropertyDef,
  type PropertyId,
  type ViewCalculation,
  type ViewConfig,
} from "@tn/core/contracts";
import { computeRollup, findOption, formatValue, getValue, groupRows, isEmptyValue, pickedOptions, relatedOf, runQuery, schemaOf, type QueryContext, type QueryRow, type Schema } from "@tn/core/domain";
import { withNumberFormat } from "../rows/rollups.ts";
import type { BuiltDatabase, BuiltPage, BuiltRow } from "./build.ts";

// The gallery's preview, computed from a built copy with the same query engine the views use. Pure.

const WEEK_START = 1;
const NO_AUTHOR_TIME = "2000-01-01T00:00:00.000Z";

type Env = { ctx: QueryContext; databases: readonly BuiltDatabase[] };
type Table = { schema: Schema; rows: readonly QueryRow[]; icons: ReadonlyMap<string, string | null> };

const plainRow = (row: BuiltRow): QueryRow => ({ id: row.id, createdTime: NO_AUTHOR_TIME, props: row.properties });
const schemaFor = (db: BuiltDatabase): Schema => schemaOf(db.properties.map(({ def }) => def));

/** A row's rollups, from the linked rows of the other database. */
function rollupsOf(row: BuiltRow, db: BuiltDatabase, databases: readonly BuiltDatabase[]): Record<PropertyId, unknown> {
  const out: Record<PropertyId, unknown> = {};
  for (const { def } of db.properties) {
    if (def.type !== "rollup") continue;
    const relation = db.properties.find((prop) => prop.def.id === def.config.relationPropertyId)?.def;
    const target = relation?.type === "relation" ? databases.find((other) => other.id === relation.config.targetCollectionId) : undefined;
    const targetDef = target?.properties.find((prop) => prop.def.id === def.config.targetPropertyId)?.def;
    if (target === undefined || targetDef === undefined) continue;
    const schema = schemaFor(target);
    const linked = relatedOf(row.properties[def.config.relationPropertyId]).flatMap((id) => target.rows.find((other) => other.id === id) ?? []);
    const values = linked.map((other) => getValue(plainRow(other), targetDef.id, schema));
    out[def.id] = withNumberFormat(computeRollup(def.config.function, targetDef, { values }), def.config.numberFormat);
  }
  return out;
}

/** The rows of a built database as the query engine reads them, rollups included. */
export function queryRowsOf(db: BuiltDatabase, databases: readonly BuiltDatabase[]): QueryRow[] {
  return db.rows.map((row) => ({ ...plainRow(row), computed: rollupsOf(row, db, databases) }));
}

function optionColor(def: PropertyDef, value: unknown): OptionColor | undefined {
  if (def.type === "multi_select") return pickedOptions(def, value)[0]?.color;
  return (def.type === "select" || def.type === "status") && typeof value === "string" ? findOption(def, value)?.color : undefined;
}

function chipOf(def: PropertyDef, row: QueryRow, { schema, ctx }: { schema: Schema; ctx: QueryContext }): PageTemplateChip {
  const value = getValue(row, def.id, schema);
  if (def.type === "checkbox") return { text: "", checked: value === true };
  const color = optionColor(def, value);
  return { text: formatValue(def, value, ctx), ...(color === undefined ? {} : { color }) };
}

const sum = (values: readonly unknown[]): number => values.reduce<number>((total, value) => total + (typeof value === "number" ? value : 0), 0);

/** The footers the catalog uses; its tests refuse any other. */
export const FOOTERS: Partial<Record<ViewCalculation, (values: readonly unknown[]) => string>> = {
  sum: (values) => `Sum ${sum(values)}`,
  count_all: (values) => `Count ${values.length}`,
  percent_checked: (values) => `${values.length === 0 ? 0 : Math.round((values.filter((value) => value === true).length / values.length) * 100)}%`,
};

type Drawn = { view: ViewConfig; rows: readonly QueryRow[]; defs: readonly PropertyDef[]; table: Table; ctx: QueryContext };

function drawTable({ view, rows, defs, table, ctx }: Drawn): PageTemplateLayout {
  return {
    type: "table",
    columns: defs.map((def) => def.name),
    rows: rows.map((row) => defs.map((def) => chipOf(def, row, { schema: table.schema, ctx }))),
    footer: defs.map((def) => {
      const kind = view.calculations?.[def.id];
      return kind === undefined ? "" : (FOOTERS[kind]?.(rows.map((row) => getValue(row, def.id, table.schema))) ?? "");
    }),
  };
}

function drawCard(row: QueryRow, { defs, table, ctx }: Drawn) {
  const title = defs.find((def) => def.type === "title");
  const env = { schema: table.schema, ctx };
  const chips = defs.filter((def) => def.type !== "title" && !isEmptyValue(def, getValue(row, def.id, table.schema)));
  return { title: title === undefined ? "" : chipOf(title, row, env).text, icon: table.icons.get(row.id) ?? null, chips: chips.map((def) => chipOf(def, row, env)) };
}

function drawBoard(drawn: Drawn): PageTemplateLayout {
  const { view, rows, table, ctx } = drawn;
  const groups = view.group === undefined ? [] : groupRows(rows, view.group, { schema: table.schema, zone: ctx.zone });
  return {
    type: "board",
    columns: groups.map((group) => ({
      name: group.option?.name ?? group.label ?? "No value",
      color: group.option?.color ?? "default",
      count: group.rows.length,
      cards: group.rows.map((row) => drawCard(row, drawn)),
    })),
  };
}

function drawCalendar(drawn: Drawn, today: string): PageTemplateLayout {
  const { view, rows, table } = drawn;
  const events = rows.flatMap((row) => {
    const value = view.calendarBy === undefined ? null : getValue(row, view.calendarBy, table.schema);
    return typeof value === "object" && value !== null && "start" in value && typeof value.start === "string" ? [{ date: value.start, title: drawCard(row, drawn).title }] : [];
  });
  return { type: "calendar", today, events };
}

/** What one view of a built database shows. */
export function drawView(db: BuiltDatabase, view: ViewConfig, { env, today }: { env: Env; today: string }): PageTemplateLayout {
  const table: Table = { schema: schemaFor(db), rows: queryRowsOf(db, env.databases), icons: new Map(db.rows.map((row) => [row.id, row.icon])) };
  const ctx = env.ctx;
  const rows = runQuery(table.rows, table.schema, { ...(view.filter === undefined ? {} : { filter: view.filter }), sorts: view.sorts, ctx });
  const defs = view.visible.flatMap((id) => db.properties.find((prop) => prop.def.id === id)?.def ?? []);
  const drawn: Drawn = { view, rows, defs, table, ctx };
  if (view.type === "board") return drawBoard(drawn);
  if (view.type === "calendar") return drawCalendar(drawn, today);
  return view.type === "list" ? { type: "list", rows: rows.map((row) => drawCard(row, drawn)) } : drawTable(drawn);
}

const textOf = (content: readonly { type: string }[]): string => content.map((run) => ("text" in run && typeof run.text === "string" ? run.text : "")).join("");

function previewDatabase(databaseId: string, page: BuiltPage, o: { env: Env; today: string }): PageTemplateBlock[] {
  const db = page.databases.find((candidate) => candidate.id === databaseId);
  const view = db?.views[0]?.config;
  if (db === undefined || view === undefined) return [];
  return [{ kind: "database", title: db.title, icon: db.icon, views: db.views.map(({ config }) => config.name), layout: drawView(db, view, o) }];
}

function previewParagraph(content: Extract<DocBlock, { type: "paragraph" }>["content"], page: BuiltPage): PageTemplateBlock {
  const mention = content.find((run) => run.type === "pageMention");
  const child = mention === undefined ? undefined : page.children.find((candidate) => candidate.id === mention.props.pageId);
  return child === undefined ? { kind: "text", text: textOf(content) } : { kind: "page", icon: child.icon, title: child.title };
}

/** Same names as the option colours; anything else draws as gray. */
const calloutColor = (raw: string | undefined): OptionColor => (["brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"] as const).find((color) => color === raw) ?? "gray";

function previewBlock(block: DocBlock, page: BuiltPage, o: { env: Env; today: string }): PageTemplateBlock[] {
  switch (block.type) {
    case "heading":
      return [{ kind: "heading", level: block.props.level, text: textOf(block.content) }];
    case "checkListItem":
      return [{ kind: "todo", text: textOf(block.content), checked: block.props.checked }];
    case "callout":
      return [{ kind: "callout", icon: block.props?.icon ?? "💡", color: calloutColor(block.props?.backgroundColor), text: textOf(block.content) }];
    case "bulletListItem":
      return [{ kind: "bullet", text: textOf(block.content) }];
    case "numberedListItem":
      return [{ kind: "numbered", text: textOf(block.content) }];
    case "paragraph":
      return [previewParagraph(block.content, page)];
    case "divider":
      return [{ kind: "divider" }];
    case "databaseView":
      return previewDatabase(block.props.databaseId, page, o);
    default:
      return [];
  }
}

export type PreviewOptions = { now: Date; zone: string; today: string };

/** The query context a reader in `zone` has; relation values show the linked rows' titles. */
export function previewContext(page: BuiltPage, { now, zone }: Pick<PreviewOptions, "now" | "zone">): QueryContext {
  const related = new Map(page.databases.flatMap((db) => db.rows.map((row) => [PageId.parse(row.id), row.title] as const)));
  return { now, zone, weekStart: WEEK_START, related };
}

export function previewTemplate(page: BuiltPage, options: PreviewOptions): PageTemplateBlock[] {
  const env: Env = { ctx: previewContext(page, options), databases: page.databases };
  return page.blocks.flatMap((block) => previewBlock(block, page, { env, today: options.today }));
}
