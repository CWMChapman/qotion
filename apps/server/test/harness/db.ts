import { createDb, type Db } from "../../src/db/client.ts";
import { loadEnv } from "../../src/env.ts";

// One pool per test file (each vitest worker imports this module afresh). Call closeTestDb in afterAll.
let current: Db | undefined;

export function getTestDb(): Db {
  current ??= createDb({ databaseUrl: loadEnv().databaseUrl, dbPoolSize: 5 });
  return current;
}

export async function closeTestDb(): Promise<void> {
  const db = current;
  current = undefined;
  await db?.close();
}
