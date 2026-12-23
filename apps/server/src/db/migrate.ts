import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";
import type pg from "pg";

export const DEFAULT_MIGRATIONS_FOLDER = fileURLToPath(new URL("./migrations", import.meta.url));
const DEFAULT_MIGRATIONS_SCHEMA = "drizzle";
// drizzle's default bookkeeping table name; we never pass migrationsTable, so it is always this.
const MIGRATIONS_TABLE = "__drizzle_migrations";
const IDENTIFIER = /^[a-z_][a-z0-9_]{0,62}$/;

export type MigrationErrorCode = "DB_NEWER_THAN_CODE" | "CHAIN_OUT_OF_ORDER" | "MIGRATION_EDITED";

export class MigrationError extends Error {
  readonly code: MigrationErrorCode;
  constructor(code: MigrationErrorCode, message: string) {
    super(message);
    this.name = "MigrationError";
    this.code = code;
  }
}

export interface MigrateOpts {
  migrationsFolder?: string;
  migrationsSchema?: string;
}

/**
 * Applies every pending migration of the chain (team-notes-coding §5).
 * Why the advisory lock: two servers booting at once must not both migrate.
 * Why readMigrationFiles: it is drizzle's own reader for the installed kit's format, so the
 * "DB newer than code" check never parses a journal the kit doesn't write.
 */
export async function migrateToHead(pool: pg.Pool, opts: MigrateOpts = {}): Promise<{ applied: number }> {
  const folder = opts.migrationsFolder ?? DEFAULT_MIGRATIONS_FOLDER;
  const schema = opts.migrationsSchema ?? DEFAULT_MIGRATIONS_SCHEMA;
  if (!IDENTIFIER.test(schema)) throw new Error("migrationsSchema must be a lower-case SQL identifier");
  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock(hashtext('tn:migrate'))");
    const files = readMigrationFiles({ migrationsFolder: folder });
    const known = Math.max(0, ...files.map((m) => m.folderMillis));
    assertStrictlyIncreasing(files);
    const newest = await newestAppliedMillis(client, schema);
    if (newest !== null && newest > known) {
      throw new MigrationError(
        "DB_NEWER_THAN_CODE",
        "The database was migrated by a newer release than this code; refusing to start",
      );
    }
    await assertAppliedUnedited(client, schema, files);
    const before = await countApplied(client, schema);
    await migrate(drizzle({ client }), { migrationsFolder: folder, migrationsSchema: schema });
    return { applied: (await countApplied(client, schema)) - before };
  } finally {
    await client.query("SELECT pg_advisory_unlock(hashtext('tn:migrate'))").catch(() => undefined);
    client.release();
  }
}

// drizzle applies an entry only when its `when` is newer than the newest applied row, so an entry
// older than a neighbour would be skipped silently; refuse such a chain instead.
function assertStrictlyIncreasing(files: { folderMillis: number }[]): void {
  for (let i = 1; i < files.length; i++) {
    const prev = files[i - 1]?.folderMillis ?? 0;
    const cur = files[i]?.folderMillis ?? 0;
    if (cur <= prev) {
      throw new MigrationError(
        "CHAIN_OUT_OF_ORDER",
        `Migration journal entry ${i} has "when" ${cur}, not after entry ${i - 1} (${prev}); regenerate it`,
      );
    }
  }
}

// drizzle stores the hash but never compares it; an applied migration whose SQL changed is refused.
async function assertAppliedUnedited(
  client: pg.PoolClient,
  schema: string,
  files: { folderMillis: number; hash: string }[],
): Promise<void> {
  if (!(await tableExists(client, schema))) return;
  const res = await client.query<{ hash: string; created_at: string }>(
    `SELECT hash, created_at::text AS created_at FROM ${tableRef(schema)}`,
  );
  const byMillis = new Map(files.map((f) => [f.folderMillis, f.hash]));
  for (const row of res.rows) {
    const expected = byMillis.get(Number(row.created_at));
    if (expected !== undefined && expected !== row.hash) {
      throw new MigrationError(
        "MIGRATION_EDITED",
        `Applied migration ${row.created_at} was edited after it was applied; a fix is a new migration`,
      );
    }
  }
}

function tableRef(schema: string): string {
  return `"${schema}"."${MIGRATIONS_TABLE}"`;
}

async function tableExists(client: pg.PoolClient, schema: string): Promise<boolean> {
  const res = await client.query<{ t: string | null }>("SELECT to_regclass($1)::text AS t", [tableRef(schema)]);
  return res.rows[0]?.t != null;
}

async function newestAppliedMillis(client: pg.PoolClient, schema: string): Promise<number | null> {
  if (!(await tableExists(client, schema))) return null;
  // created_at is bigint → pg returns it as a string.
  const res = await client.query<{ m: string | null }>(`SELECT max(created_at)::text AS m FROM ${tableRef(schema)}`);
  const m = res.rows[0]?.m;
  return m == null ? null : Number(m);
}

async function countApplied(client: pg.PoolClient, schema: string): Promise<number> {
  if (!(await tableExists(client, schema))) return 0;
  const res = await client.query<{ n: string }>(`SELECT count(*)::text AS n FROM ${tableRef(schema)}`);
  return Number(res.rows[0]?.n ?? "0");
}
