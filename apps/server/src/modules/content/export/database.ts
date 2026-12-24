import { ROWS_LIMIT_MAX, type CollectionBundle, type CollectionId, type FileId, type PropertyDefParsed, type Row, type RowId } from "@tn/core/contracts";
import { filesOf, getValue, relatedOf, schemaOf, type QueryRow, type Schema } from "@tn/core/domain";
import type { ServiceCtx } from "../../../db/ctx.ts";
import type { CollectionService } from "../collections/public.ts";
import type { RowService } from "../rows/public.ts";
import { relativeLink } from "./paths.ts";
import { mdLink, propertyLine, type RenderContext } from "./render.ts";
import type { ExportNode } from "./plan.ts";
import { exportValue, toCsv } from "./values.ts";

export type DatabaseDeps = { collections: Pick<CollectionService, "get">; rows: Pick<RowService, "list"> };

/** A database's properties and rows as this person sees them. */
export type ExportDatabase = {
  description: string;
  defs: readonly PropertyDefParsed[];
  schema: Schema;
  rows: readonly Row[];
  related: ReadonlyMap<RowId, string>;
  /** The database has more rows than the server lists. */
  truncated: boolean;
};

export async function loadDatabase(deps: DatabaseDeps, ctx: ServiceCtx, o: { id: CollectionId; only?: RowId }): Promise<ExportDatabase> {
  const bundle: CollectionBundle = await deps.collections.get(ctx, { collectionId: o.id });
  const defs = bundle.properties.map((property) => property.def);
  const rows: Row[] = [];
  const related = new Map<RowId, string>();
  let truncated = false;
  let cursor: string | null = null;
  do {
    const page: Awaited<ReturnType<RowService["list"]>> = await deps.rows.list(ctx, {
      collectionId: o.id,
      limit: ROWS_LIMIT_MAX,
      ...(o.only === undefined ? {} : { ids: [o.only] }),
      ...(cursor === null ? {} : { cursor }),
    });
    rows.push(...page.rows);
    for (const ref of page.related ?? []) related.set(ref.id, ref.title);
    truncated ||= page.truncated;
    cursor = page.nextCursor;
  } while (cursor !== null);
  return { description: bundle.collection.description, defs, schema: schemaOf(defs), rows, related, truncated };
}

/** The uploaded files these rows' properties name. */
export function rowFileIds(database: ExportDatabase): FileId[] {
  const ids = database.defs.filter((def) => def.type === "files").map((def) => def.id);
  return database.rows.flatMap((row) => ids.flatMap((id) => filesOf(row.props[id]).flatMap((item) => (item.kind === "file" ? [item.fileId] : []))));
}

const toQueryRow = (row: Row): QueryRow => ({
  id: row.id,
  createdTime: row.createdAt,
  createdBy: row.createdBy,
  lastEditedTime: row.lastEditedAt ?? row.updatedAt,
  lastEditedBy: row.lastEditedBy ?? row.updatedBy,
  props: row.props,
  computed: row.rollups,
});

function valuesContext(o: RenderContext, database: ExportDatabase, from: string) {
  return {
    people: o.people,
    related: database.related,
    filePath: (fileId: string) => {
      const file = o.attachments.get(fileId);
      return file === null ? null : relativeLink(from, file.path);
    },
  };
}

export function databaseCsv(o: RenderContext, node: ExportNode, database: ExportDatabase): string {
  const ctx = valuesContext(o, database, `${node.path}.csv`);
  const rows = database.rows.map((row) => {
    const source = toQueryRow(row);
    return database.defs.map((def) => exportValue(def, getValue(source, def.id, database.schema), ctx));
  });
  return toCsv([database.defs.map((def) => def.name), ...rows]);
}

/** Links for the values that name something else in the archive; null for every other value. */
function linkedValue(o: RenderContext, from: string, value: { def: PropertyDefParsed; raw: unknown; related: ExportDatabase["related"] }): string | null {
  const { def, raw, related } = value;
  if (def.type === "relation") {
    const links = relatedOf(raw).flatMap((id) => {
      const target = o.plan.byId.get(id);
      const title = related.get(id);
      if (title === undefined) return [];
      return target === undefined ? [title] : [mdLink(title === "" ? "Untitled" : title, from, `${target.path}.md`)];
    });
    return links.join(", ");
  }
  if (def.type !== "files") return null;
  return filesOf(raw)
    .map((item) => {
      if (item.kind === "link") return `<${item.url}>`;
      const file = o.attachments.get(item.fileId);
      return file === null ? `${item.name} (not available)` : mdLink(item.name, from, file.path);
    })
    .join(", ");
}

/** A row's filled-in properties, one line each; its title is the page's heading. */
export function rowIntro(o: RenderContext, node: ExportNode, source: { database: ExportDatabase; row: Row }): string[] {
  const { database, row } = source;
  const from = `${node.path}.md`;
  const ctx = valuesContext(o, database, from);
  const query = toQueryRow(row);
  return database.defs.flatMap((def) => {
    if (def.type === "title") return [];
    const raw = getValue(query, def.id, database.schema);
    const linked = linkedValue(o, from, { def, raw, related: database.related });
    if (linked !== null) return linked === "" ? [] : [propertyLine(def.name, { markdown: linked })];
    const text = exportValue(def, raw, ctx);
    return text === "" ? [] : [propertyLine(def.name, { text })];
  });
}
