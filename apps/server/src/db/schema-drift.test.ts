import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { generateDrizzleJson, generateMigration, type DrizzleSnapshotJSON } from "drizzle-kit/api";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS = path.join(here, "migrations");

// The same files `drizzle.config.ts` globs: every module's tables.ts plus db/tables.ts.
async function schemaExports(): Promise<Record<string, unknown>> {
  const modulesDir = path.join(here, "..", "modules");
  const files = fs
    .readdirSync(modulesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(modulesDir, d.name, "tables.ts")))
    .map((d) => path.join(modulesDir, d.name, "tables.ts"));
  const all: Record<string, unknown> = {};
  for (const file of [...files, path.join(here, "tables.ts")]) Object.assign(all, await import(file));
  return all;
}

function lastSnapshot(): DrizzleSnapshotJSON {
  const journal: unknown = JSON.parse(fs.readFileSync(path.join(MIGRATIONS, "meta", "_journal.json"), "utf8"));
  const entries =
    typeof journal === "object" && journal !== null && "entries" in journal && Array.isArray(journal.entries)
      ? journal.entries
      : [];
  const idx = entries.length - 1;
  const raw = fs.readFileSync(path.join(MIGRATIONS, "meta", `${String(idx).padStart(4, "0")}_snapshot.json`), "utf8");
  return JSON.parse(raw) as DrizzleSnapshotJSON;
}

describe("schema/migration drift", () => {
  it("the tables.ts schema equals the last migration snapshot (drizzle-kit generate would write nothing)", async () => {
    const current = generateDrizzleJson(await schemaExports());
    const statements = await generateMigration(lastSnapshot(), current);
    expect(statements).toEqual([]);
  });
});
