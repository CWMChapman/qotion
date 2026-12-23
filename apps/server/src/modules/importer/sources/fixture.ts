import { readFile, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { type NotionExport, parseNotionExport } from "@tn/core/contracts";
import type { LoadFixture } from "../types.ts";
import { notionMarkdownToBlocks } from "./notion-markdown.ts";

// Dev/test source only (scripts/notion-raw is not shipped). Reads the raw Notion export files
// (schema.json, rows.json, bodies/*.md) and maps them to the source-agnostic NotionExport contract.

const here = dirname(fileURLToPath(import.meta.url));
/** Repo root from apps/server/src/modules/importer/sources. */
const REPO_ROOT = join(here, "..", "..", "..", "..", "..", "..");
const DEFAULT_ROOT = join(REPO_ROOT, "scripts", "notion-raw");

const KNOWN_TYPES: ReadonlySet<string> = new Set([
  "title",
  "text",
  "select",
  "multi_select",
  "email",
  "phone",
  "status",
  "date",
  "url",
  "number",
  "checkbox",
  "files",
  "formula",
  "created_time",
  "last_edited_time",
  "created_by",
  "last_edited_by",
  "person",
]);

const RawProperty = z.looseObject({
  name: z.string(),
  type: z.string(),
  options: z.unknown().optional(),
  groups: z.unknown().optional(),
  defaultOption: z.unknown().optional(),
  formula: z.unknown().optional(),
});
type RawProperty = z.infer<typeof RawProperty>;

const RawSchema = z.object({
  database: z.looseObject({ id: z.string(), title: z.string(), description: z.string().optional() }),
  properties: z.array(RawProperty),
  views: z.array(z.unknown()).optional(),
});

const RawRows = z.array(z.looseObject({ id: z.string(), createdTime: z.string(), lastEditedTime: z.string().optional() }));
// A raw property of the same name holds a string or a number, never this shape.
const RawCover = z.object({ type: z.enum(["external", "file"]), url: z.string() });
type RawRow = z.infer<typeof RawRows>[number];

const text = (v: unknown): string | null => (typeof v === "string" ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" ? v : null);

/** A raw property → NotionProperty input; a type we do not map becomes `unsupported` (kept by name). */
function toProperty(p: RawProperty): Record<string, unknown> {
  if (KNOWN_TYPES.has(p.type)) return { ...p, notionType: p.type };
  return { name: p.name, type: "unsupported", notionType: p.type };
}

const RawFile = z.union([z.string().transform((url) => ({ url, name: "" })), z.object({ url: z.string(), name: z.string().default("") })]);

/** A files cell: a list of URLs or `{url, name}`, as an array or JSON text. */
function fileList(raw: unknown): Array<{ url: string; name: string }> {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      value = [raw];
    }
  }
  return z.array(RawFile).safeParse(value).data ?? [];
}

/** A multi-select cell: a list of names, as an array or JSON text. */
function nameList(raw: unknown): string[] {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      value = raw === "" ? [] : [raw];
    }
  }
  return z.array(z.string()).safeParse(value).data ?? [];
}

/** A date cell is spread over `date:<name>:start|end|is_datetime`. */
function dateCell(name: string, row: RawRow): Record<string, unknown> {
  const start = text(row[`date:${name}:start`]);
  if (!start) return { type: "empty" };
  return {
    type: "date",
    start,
    end: text(row[`date:${name}:end`]),
    isDatetime: num(row[`date:${name}:is_datetime`]) === 1,
  };
}

const CELLS: Readonly<Record<string, (raw: unknown) => Record<string, unknown>>> = {
  select: (raw) => ({ type: "option", name: text(raw) }),
  status: (raw) => ({ type: "option", name: text(raw) }),
  multi_select: (raw) => ({ type: "options", names: nameList(raw) }),
  url: (raw) => ({ type: "url", value: text(raw) }),
  number: (raw) => ({ type: "number", value: num(raw) }),
  checkbox: (raw) => ({ type: "checkbox", value: raw === "__YES__" }),
  files: (raw) => ({ type: "files", files: fileList(raw) }),
  // A people cell is a list of names (or comma-separated, as in Notion's CSV export).
  person: (raw) => ({ type: "people", people: nameList(raw).flatMap((cell) => cell.split(",")).map((name) => name.trim()).filter(Boolean).map((name) => ({ notionId: name, name })) }),
};

/** One row cell → NotionValue input, or undefined when the property carries no value (formula, computed, unsupported). */
function toValue(p: Record<string, unknown>, row: RawRow): Record<string, unknown> | undefined {
  const name = text(p.name) ?? "";
  const raw = row[name];
  if (p.type === "email" || p.type === "phone") return { type: "plain", value: text(raw) };
  switch (p.type) {
    case "title":
    case "text": {
      const t = text(raw);
      return { type: "rich_text", spans: t ? [{ text: t }] : [] };
    }
    case "date":
      return dateCell(name, row);
    default:
      return CELLS[text(p.type) ?? ""]?.(raw);
  }
}

function toRow(properties: Record<string, unknown>[], row: RawRow): Record<string, unknown> {
  const props: Record<string, unknown> = {};
  for (const p of properties) {
    const value = toValue(p, row);
    if (value) props[text(p.name) ?? ""] = value;
  }
  const lastEditedTime = row.lastEditedTime?.replace(" ", "T");
  const cover = RawCover.safeParse(row["cover"]).data;
  return {
    id: row.id,
    createdTime: row.createdTime.replace(" ", "T"),
    ...(lastEditedTime ? { lastEditedTime } : {}),
    props,
    ...(cover === undefined ? {} : { cover }),
  };
}

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, "utf8"));
}

async function readBodies(dir: string): Promise<Record<string, unknown>> {
  const bodies: Record<string, unknown> = {};
  const files = (await readdir(dir)).filter((f) => f.endsWith(".md")).sort();
  for (const file of files) {
    bodies[file.replace(/\.md$/, "")] = notionMarkdownToBlocks(await readFile(join(dir, file), "utf8"));
  }
  return bodies;
}

/** Loads a raw Notion export directory into the NotionExport contract. */
export const loadFixtureExport: LoadFixture = async (opts = {}): Promise<NotionExport> => {
  const root = opts.rootDir ?? DEFAULT_ROOT;
  const schema = RawSchema.parse(await readJson(join(root, "schema.json")));
  const rows = RawRows.parse(await readJson(join(root, "rows.json")));
  const properties = schema.properties.map(toProperty);
  const bodies = await readBodies(join(root, "bodies"));
  return parseNotionExport({
    v: 1,
    source: "fixture",
    database: schema.database,
    properties,
    views: schema.views ?? [],
    rows: rows.map((row) => toRow(properties, row)),
    bodies,
  });
};
