import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import type { Env } from "../env.ts";

export interface Db {
  pool: pg.Pool;
  orm: NodePgDatabase;
  close(): Promise<void>;
}

/** The one `pg` pool of the process (team-notes-coding §8). Everything else borrows from it. */
export function createDb(env: Pick<Env, "databaseUrl" | "dbPoolSize">): Db {
  const pool = new pg.Pool({ connectionString: env.databaseUrl, max: env.dbPoolSize });
  // Why: pg emits this when an idle connection drops (say, Postgres restarts). Without a listener it ends the process;
  // the pool has already discarded the connection and opens a new one when it is needed.
  pool.on("error", (err) => {
    console.error(JSON.stringify({ level: "error", msg: "idle database connection lost", err: err.message }));
  });
  const orm = drizzle({ client: pool });
  let closing: Promise<void> | undefined;
  return {
    pool,
    orm,
    // Why memoised: pg throws if end() is called twice (signal handler + test teardown may both close).
    close: () => (closing ??= pool.end()),
  };
}
