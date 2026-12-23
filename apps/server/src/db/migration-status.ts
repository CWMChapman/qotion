import { readMigrationFiles } from "drizzle-orm/migrator";
import type pg from "pg";
import { DEFAULT_MIGRATIONS_FOLDER } from "./migrate.ts";

const MIGRATIONS_TABLE = '"drizzle"."__drizzle_migrations"';

type Journal = ReturnType<typeof readMigrationFiles>;

// The journal ships with the build and cannot change under a running process: read it once per folder,
// not (synchronously, with a sha256 per file) on every readiness probe.
const journals = new Map<string, Journal>();

function journalFor(folder: string): Journal {
  let files = journals.get(folder);
  if (files === undefined) {
    files = readMigrationFiles({ migrationsFolder: folder });
    journals.set(folder, files);
  }
  return files;
}

async function tableExists(pool: pg.Pool): Promise<boolean> {
  const res = await pool.query<{ t: string | null }>("SELECT to_regclass($1)::text AS t", [MIGRATIONS_TABLE]);
  return res.rows[0]?.t != null;
}

async function appliedCount(pool: pg.Pool): Promise<number> {
  const res = await pool.query<{ count: number }>(`SELECT count(*)::int AS count FROM ${MIGRATIONS_TABLE}`);
  return res.rows[0]?.count ?? 0;
}

/**
 * Returns true when `drizzle.__drizzle_migrations` matches the local migration journal
 * in both entry count and last migration hash.
 */
export async function migrationsCurrent(
  pool: pg.Pool,
  folder: string = DEFAULT_MIGRATIONS_FOLDER,
): Promise<boolean> {
  const files = journalFor(folder);
  const exists = await tableExists(pool);

  if (files.length === 0) {
    return !exists || (await appliedCount(pool)) === 0;
  }
  if (!exists || (await appliedCount(pool)) !== files.length) {
    return false;
  }

  const lastRes = await pool.query<{ hash: string }>(
    `SELECT hash FROM ${MIGRATIONS_TABLE} ORDER BY created_at DESC, id DESC LIMIT 1`,
  );
  const expectedLastHash = files[files.length - 1]?.hash;
  return expectedLastHash !== undefined && lastRes.rows[0]?.hash === expectedLastHash;
}
