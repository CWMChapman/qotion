import { describe, expect, it, vi } from "vitest";
import { getTestDb } from "../../test/harness/db.ts";
import { createDb } from "./client.ts";

describe("createDb", () => {
  it("survives losing an idle connection and reconnects", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const databaseUrl = getTestDb().pool.options.connectionString;
    if (databaseUrl === undefined) throw new Error("test database has no connection string");
    const db = createDb({ databaseUrl, dbPoolSize: 1 });
    try {
      const { rows } = await db.pool.query<{ pid: number }>("select pg_backend_pid() as pid");
      await getTestDb().pool.query("select pg_terminate_backend($1)", [rows[0]?.pid]);
      await vi.waitFor(() => expect(log).toHaveBeenCalledWith(expect.stringContaining("idle database connection lost")));
      await expect(db.pool.query("select 1 as ok")).resolves.toMatchObject({ rows: [{ ok: 1 }] });
    } finally {
      await db.close();
      log.mockRestore();
    }
  });
});
