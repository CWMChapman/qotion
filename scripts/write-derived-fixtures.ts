// Files derived from the generated export: the web test fixture and the importer's view and parity data.
import { writeFileSync } from "node:fs";

interface Export {
  database: object;
  properties: Array<{ name: string; type: string }>;
  views: object[];
  rows: Array<Record<string, unknown> & { id: string }>;
}

const at = (path: string): URL => new URL(`../${path}`, import.meta.url);
const write = (path: string, value: unknown): void => writeFileSync(at(path), `${JSON.stringify(value, null, 2)}\n`);
const text = (v: unknown): string => (typeof v === "string" ? v : "");

function value(row: Record<string, unknown>, name: string, type: string): unknown {
  if (type === "date") {
    const start = row[`date:${name}:start`];
    if (!start) return null;
    return { start, end: row[`date:${name}:end`] ?? null, isDatetime: row[`date:${name}:is_datetime`] === 1 };
  }
  if (type === "checkbox") return row[name] === "__YES__";
  if (type === "number") return row[name] ?? null;
  if (type === "title" || type === "text") return text(row[name]);
  return text(row[name]) || null;
}

export function writeDerived({ database, properties, views, rows }: Export): void {
  const stored = properties.filter((p) => p.type !== "formula");
  write("apps/web/src/test/database-fixtures/event-planner.json", {
    database,
    properties,
    views,
    rows: rows.map((row) => ({
      id: row.id,
      url: row["url"],
      createdTime: text(row["createdTime"]).replace(" ", "T"),
      props: Object.fromEntries(stored.map((p) => [p.name, value(row, p.name, p.type)])),
    })),
  });
  write("apps/server/src/modules/importer/views/5a1c0de0000040008000000000000001.json", views);

  const thisWeek = rows
    .map((row) => ({ id: row.id.replaceAll("-", ""), start: text(row["date:Event Date:start"]) }))
    .filter(({ start }) => start >= "2026-12-09" && start.slice(0, 10) <= "2026-12-16")
    .sort((a, b) => a.start.localeCompare(b.start));
  write("apps/server/src/modules/importer/__parity__/this-week.json", {
    v: 1,
    view: "Next 7 Days",
    now: "2026-12-09T12:00:00Z",
    zone: "UTC",
    ids: thisWeek.map((row) => row.id),
  });
}
