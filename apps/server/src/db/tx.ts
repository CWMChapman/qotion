import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type pg from "pg";

export type WriteTx = { orm: NodePgDatabase; client: pg.PoolClient };

/**
 * One transaction on one pooled connection: COMMIT on success, ROLLBACK on throw, always release.
 * The caller's error always wins; a failed ROLLBACK means the connection is suspect, so it is
 * released with an error and the pool destroys it instead of reusing it.
 */
export async function runInTx<R>(pool: pg.Pool, fn: (tx: WriteTx) => Promise<R>): Promise<R> {
  const client = await pool.connect();
  let broken: Error | undefined;
  try {
    await client.query("BEGIN");
    try {
      const result = await fn({ orm: drizzle({ client }), client });
      await client.query("COMMIT");
      return result;
    } catch (err) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackErr) {
        broken = rollbackErr instanceof Error ? rollbackErr : new Error("rollback failed");
      }
      throw err;
    }
  } finally {
    client.release(broken);
  }
}
