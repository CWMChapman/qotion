import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { afterAll, describe, expect, it } from "vitest";
import { closeTestDb, getTestDb } from "../../test/harness/db.ts";
import { DEFAULT_MIGRATIONS_FOLDER, MigrationError, migrateToHead } from "./migrate.ts";

// Each case uses its own bookkeeping schema so it never touches the harness's `drizzle` schema.
const schemas: string[] = [];
function freshSchema(): string {
  const name = `mig_${randomBytes(6).toString("hex")}`;
  schemas.push(name);
  return name;
}

// Every case gets its own migrations folder, so the result never depends on the real chain under
// src/db/migrations (globalSetup has already migrated `public` with it). Nothing here touches `public`.
const folders: string[] = [];
interface TestMigration {
  tag: string;
  millis: number;
  sql: string;
}
function chainFolder(migrations: TestMigration[] = []): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tn-migrate-chain-"));
  folders.push(dir);
  fs.mkdirSync(path.join(dir, "meta"));
  fs.writeFileSync(
    path.join(dir, "meta", "_journal.json"),
    JSON.stringify({
      version: "7",
      dialect: "postgresql",
      entries: migrations.map((m, idx) => ({ idx, version: "7", when: m.millis, tag: m.tag, breakpoints: true })),
    }),
  );
  for (const m of migrations) fs.writeFileSync(path.join(dir, `${m.tag}.sql`), m.sql);
  return dir;
}

// A one-migration chain whose statement is NOT idempotent and that holds for a while, so two unlocked
// runs race and the loser fails with "already exists". The table is dropped in afterAll.
const lockTable = `lock_probe_${randomBytes(6).toString("hex")}`;
const lockFolder = chainFolder([
  {
    tag: "0000_lock",
    millis: 1700000000000,
    sql: `CREATE TABLE "${lockTable}" (id integer);\n--> statement-breakpoint\nSELECT pg_sleep(0.3);\n`,
  },
]);

async function bookkeepingTable(schema: string): Promise<string | null> {
  const res = await getTestDb().pool.query<{ t: string | null }>("SELECT to_regclass($1)::text AS t", [
    `"${schema}"."__drizzle_migrations"`,
  ]);
  return res.rows[0]?.t ?? null;
}

describe("migrateToHead", () => {
  afterAll(async () => {
    for (const schema of schemas) await getTestDb().pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await getTestDb().pool.query(`DROP TABLE IF EXISTS "${lockTable}"`);
    for (const dir of folders) fs.rmSync(dir, { recursive: true, force: true });
    await closeTestDb();
  });

  it("empty chain → applies nothing and creates the bookkeeping table", async () => {
    const schema = freshSchema();
    const opts = { migrationsFolder: chainFolder(), migrationsSchema: schema };
    await expect(migrateToHead(getTestDb().pool, opts)).resolves.toEqual({ applied: 0 });
    expect(await bookkeepingTable(schema)).not.toBeNull();
  });

  it("two concurrent calls both resolve", async () => {
    const schema = freshSchema();
    const pool = getTestDb().pool;
    const opts = { migrationsFolder: chainFolder(), migrationsSchema: schema };
    const results = await Promise.all([migrateToHead(pool, opts), migrateToHead(pool, opts)]);
    expect(results).toEqual([{ applied: 0 }, { applied: 0 }]);
  });

  it("two concurrent calls on a chain with a real migration: one applies it, the other applies nothing", async () => {
    const schema = freshSchema();
    const pool = getTestDb().pool;
    const opts = { migrationsFolder: lockFolder, migrationsSchema: schema };
    // Without the advisory lock both runs execute CREATE TABLE and one rejects; with it they serialise.
    const results = await Promise.all([migrateToHead(pool, opts), migrateToHead(pool, opts)]);
    expect(results.map((r) => r.applied).sort()).toEqual([0, 1]);
  });

  it("a database migrated by a newer release → DB_NEWER_THAN_CODE", async () => {
    const schema = freshSchema();
    const pool = getTestDb().pool;
    const folder = chainFolder([{ tag: "0000_known", millis: 1700000000000, sql: "SELECT 1;\n" }]);
    const opts = { migrationsFolder: folder, migrationsSchema: schema };
    await migrateToHead(pool, opts);
    const known = Math.max(0, ...readMigrationFiles({ migrationsFolder: folder }).map((m) => m.folderMillis));
    await pool.query(`INSERT INTO "${schema}"."__drizzle_migrations" (hash, created_at) VALUES ('future', $1)`, [
      known + 1,
    ]);
    const err = await migrateToHead(pool, opts).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MigrationError);
    expect((err as MigrationError).code).toBe("DB_NEWER_THAN_CODE");
  });

  it("a journal entry older than an applied one → CHAIN_OUT_OF_ORDER, not silently skipped", async () => {
    const schema = freshSchema();
    const pool = getTestDb().pool;
    const first = { tag: "0000_a", millis: 2000, sql: "SELECT 1;\n" };
    await migrateToHead(pool, { migrationsFolder: chainFolder([first]), migrationsSchema: schema });
    const second = { tag: "0001_b", millis: 1000, sql: "SELECT 2;\n" };
    const opts = { migrationsFolder: chainFolder([first, second]), migrationsSchema: schema };
    const err = await migrateToHead(pool, opts).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MigrationError);
    expect((err as MigrationError).code).toBe("CHAIN_OUT_OF_ORDER");
  });

  it("an applied migration whose SQL was edited → MIGRATION_EDITED", async () => {
    const schema = freshSchema();
    const pool = getTestDb().pool;
    const m = { tag: "0000_a", millis: 2000, sql: "SELECT 1;\n" };
    await migrateToHead(pool, { migrationsFolder: chainFolder([m]), migrationsSchema: schema });
    const edited = chainFolder([{ ...m, sql: "SELECT 2;\n" }]);
    const err = await migrateToHead(pool, { migrationsFolder: edited, migrationsSchema: schema }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(MigrationError);
    expect((err as MigrationError).code).toBe("MIGRATION_EDITED");
  });

  it("the real journal's `when` strictly increases with idx", () => {
    const files = readMigrationFiles({ migrationsFolder: DEFAULT_MIGRATIONS_FOLDER });
    files.forEach((f, i) => {
      if (i > 0) expect(f.folderMillis).toBeGreaterThan(files[i - 1]?.folderMillis ?? 0);
    });
  });

  it("rejects a schema name that is not a plain identifier", async () => {
    await expect(migrateToHead(getTestDb().pool, { migrationsSchema: 'x"; DROP' })).rejects.toThrow(/identifier/);
  });
});
