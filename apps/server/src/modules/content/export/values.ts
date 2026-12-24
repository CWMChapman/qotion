import type { PropertyDefParsed } from "@tn/core/contracts";
import { filesOf, formatValue, type ValueContext } from "@tn/core/domain";

/** How an uploaded file named by a property is written: its path in the archive, or null when it is not in it. */
export type FilePath = (fileId: string) => string | null;
export type ExportValueContext = ValueContext & { filePath: FilePath };

type Range = { start: string; end?: unknown };
const isRange = (v: unknown): v is Range => typeof v === "object" && v !== null && "start" in v && typeof v.start === "string";
const dates = (v: Range): string => (typeof v.end === "string" ? `${v.start} → ${v.end}` : v.start);

function filesValue(v: unknown, filePath: FilePath): string {
  return filesOf(v).map((item) => (item.kind === "link" ? item.url : (filePath(item.fileId) ?? item.name))).join(", ");
}

/** A property value as data rather than as display text: ISO dates, plain numbers and true/false. */
export function exportValue(def: PropertyDefParsed, v: unknown, ctx: ExportValueContext): string {
  if (v === null || v === undefined) return "";
  if (def.type === "checkbox") return v === true ? "true" : "false";
  if (def.type === "number") return typeof v === "number" ? String(v) : "";
  if (def.type === "files") return filesValue(v, ctx.filePath);
  if (isRange(v)) return dates(v);
  return formatValue(def, v, { ...ctx, zone: "UTC" });
}

const cell = (value: string): string => (/[",\r\n]/.test(value) || value !== value.trim() ? `"${value.replaceAll('"', '""')}"` : value);

/** RFC 4180, with the byte order mark Excel needs to read UTF-8. */
export function toCsv(rows: readonly (readonly string[])[]): string {
  return `\uFEFF${rows.map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`;
}
