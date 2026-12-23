import { createDb } from "../../src/db/client.ts";
import { migrateToHead } from "../../src/db/migrate.ts";
import { loadEnv } from "../../src/env.ts";

const DB_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

/**
 * Returns the database name of `databaseUrl`, or throws unless it is clearly a test database
 * (name starts with `tn_` or contains `test`). Why: global setup DROPS schemas.
 */
export function assertTestDatabase(databaseUrl: string): string {
  const name = decodeURIComponent(new URL(databaseUrl).pathname.replace(/^\//, ""));
  if (!name.startsWith("tn_") && !name.includes("test")) {
    throw new Error(`Refusing to reset database "${name}": test databases start with "tn_" or contain "test"`);
  }
  return name;
}

function hasCode(err: unknown, code: string): boolean {
  return err instanceof Error && "code" in err && err.code === code;
}

async function ensureDatabase(databaseUrl: string, name: string): Promise<void> {
  const probe = createDb({ databaseUrl, dbPoolSize: 1 });
  try {
    await probe.pool.query("SELECT 1");
    return;
  } catch (err) {
    if (!hasCode(err, "3D000")) throw err; // 3D000 = invalid_catalog_name (database missing)
  } finally {
    await probe.close();
  }
  if (!DB_NAME.test(name)) throw new Error(`Cannot create database "${name}": not a plain identifier`);
  const adminUrl = new URL(databaseUrl);
  adminUrl.pathname = "/postgres";
  const admin = createDb({ databaseUrl: adminUrl.toString(), dbPoolSize: 1 });
  try {
    await admin.pool.query(`CREATE DATABASE "${name}"`);
  } catch (err) {
    if (!hasCode(err, "42P04")) throw err; // 42P04 = duplicate_database (created concurrently)
  } finally {
    await admin.close();
  }
}

/** vitest globalSetup: fresh schemas in the test database, migrated to head once per run. */
export default async function globalSetup(): Promise<void> {
  const { databaseUrl } = loadEnv();
  const name = assertTestDatabase(databaseUrl);
  await ensureDatabase(databaseUrl, name);
  const db = createDb({ databaseUrl, dbPoolSize: 2 });
  try {
    await db.pool.query(
      "DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public; " +
        "DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA IF EXISTS pgboss CASCADE;",
    );
    await migrateToHead(db.pool);
  } finally {
    await db.close();
  }
}
