import type pg from "pg";
import { describe, expect, it, vi } from "vitest";
import { runInTx } from "./tx.ts";

function fakePool(query: (sql: string) => Promise<unknown>): { pool: pg.Pool; release: ReturnType<typeof vi.fn> } {
  const release = vi.fn();
  const client = { query: vi.fn(query), release };
  const pool = { connect: async () => client } as unknown as pg.Pool;
  return { pool, release };
}

describe("runInTx", () => {
  it("commits and releases a healthy client", async () => {
    const seen: string[] = [];
    const { pool, release } = fakePool(async (sql) => void seen.push(sql));
    await expect(runInTx(pool, async () => 42)).resolves.toBe(42);
    expect(seen).toEqual(["BEGIN", "COMMIT"]);
    expect(release).toHaveBeenCalledWith(undefined);
  });

  it("rolls back and rethrows the original error", async () => {
    const seen: string[] = [];
    const { pool, release } = fakePool(async (sql) => void seen.push(sql));
    const boom = new Error("boom");
    await expect(runInTx(pool, async () => Promise.reject(boom))).rejects.toBe(boom);
    expect(seen).toEqual(["BEGIN", "ROLLBACK"]);
    expect(release).toHaveBeenCalledWith(undefined);
  });

  it("a failing ROLLBACK keeps the original error and destroys the connection", async () => {
    const { pool, release } = fakePool(async (sql) => {
      if (sql === "ROLLBACK") throw new Error("connection terminated");
    });
    const boom = new Error("boom");
    await expect(runInTx(pool, async () => Promise.reject(boom))).rejects.toBe(boom);
    expect(release).toHaveBeenCalledTimes(1);
    expect(release.mock.calls[0]?.[0]).toBeInstanceOf(Error);
  });
});
