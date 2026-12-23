import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import { migrateToHead } from "../../db/migrate.ts";
import { loadEnv } from "../../env.ts";

const M6_TABLES = ["mcp_grants", "api_tokens"] as const;

const pool = (): pg.Pool => getTestDb().pool;

function errField(err: unknown, key: "code" | "constraint"): string | undefined {
  for (const holder of [err, typeof err === "object" && err !== null ? Reflect.get(err, "cause") : undefined]) {
    if (typeof holder !== "object" || holder === null) continue;
    const value = Reflect.get(holder, key);
    if (typeof value === "string") return value;
  }
  return undefined;
}

async function seed(): Promise<{ userId: string; workspaceId: string }> {
  const userId = randomUUID();
  await pool().query(`INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, 'U', $2, true)`, [userId, `${userId}@test.local`]);
  const workspaceId = randomUUID();
  await pool().query(`INSERT INTO workspaces (id, slug, name, kind, created_by) VALUES ($1, $2, 'WS', 'shared', $3)`, [
    workspaceId,
    `ws-${workspaceId.slice(0, 8)}`,
    userId,
  ]);
  return { userId, workspaceId };
}

function insertGrant(s: { userId: string; workspaceId: string }, consentId: string, id: string = randomUUID()): Promise<unknown> {
  return pool()
    .query(`INSERT INTO mcp_grants (id, consent_id, workspace_id, user_id, client_id) VALUES ($1, $2, $3, $4, 'client-1')`, [
      id,
      consentId,
      s.workspaceId,
      s.userId,
    ])
    .catch((e: unknown) => e);
}

function insertToken(s: { userId: string; workspaceId: string }, tokenHash: string, scope = "read"): Promise<unknown> {
  return pool()
    .query(
      `INSERT INTO api_tokens (id, workspace_id, user_id, name, prefix, token_hash, scope) VALUES ($1, $2, $3, 'cli', 'tn_pat_abcde', $4, $5)`,
      [randomUUID(), s.workspaceId, s.userId, tokenHash, scope],
    )
    .catch((e: unknown) => e);
}

const hash = (): string => randomBytes(32).toString("hex");

describe("m6 tables: mcp_grants and api_tokens", () => {
  afterAll(async () => {
    await closeTestDb();
  });

  it("migrating an empty database to head creates both tables", async () => {
    const target = new URL(loadEnv().databaseUrl);
    const scratchDb = `tn_m6_${randomBytes(6).toString("hex")}`;
    await pool().query(`CREATE DATABASE "${scratchDb}"`);
    target.pathname = `/${scratchDb}`;
    const fresh = new pg.Pool({ connectionString: target.toString(), max: 2 });
    try {
      await migrateToHead(fresh);
      const res = await fresh.query<{ table_name: string }>(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`);
      const names = new Set(res.rows.map((r) => r.table_name));
      for (const table of M6_TABLES) expect(names.has(table), `missing table ${table}`).toBe(true);
      await expect(migrateToHead(fresh)).resolves.toEqual({ applied: 0 });
    } finally {
      await fresh.end();
      await pool().query(`DROP DATABASE IF EXISTS "${scratchDb}"`);
    }
  });

  it("pg_indexes has the unique and partial indexes from the Data Model", async () => {
    const res = await pool().query<{ indexname: string; indexdef: string }>(
      `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = ANY($1)`,
      [[...M6_TABLES]],
    );
    const defs = new Map(res.rows.map((r) => [r.indexname, r.indexdef]));
    expect(defs.get("mcp_grants_consent_workspace_uq")).toMatch(/UNIQUE.*\(consent_id, workspace_id\)/);
    expect(defs.get("mcp_grants_workspace_id_id_uq")).toMatch(/UNIQUE.*\(workspace_id, id\)/);
    expect(defs.get("api_tokens_workspace_id_id_uq")).toMatch(/UNIQUE.*\(workspace_id, id\)/);
    expect(defs.get("api_tokens_token_hash_unique")).toMatch(/UNIQUE.*\(token_hash\)/);
    expect(defs.get("mcp_grants_user_client_active_idx")).toMatch(/\(user_id, client_id\) WHERE \(revoked_at IS NULL\)/);
    expect(defs.get("api_tokens_user_workspace_active_idx")).toMatch(/\(user_id, workspace_id\) WHERE \(revoked_at IS NULL\)/);
  });

  it("mcp_grants: one row per (consent, workspace); a second consent for the same workspace is fine", async () => {
    const s = await seed();
    const consent = randomUUID();
    expect(await insertGrant(s, consent)).toMatchObject({ rowCount: 1 });
    const dup = await insertGrant(s, consent);
    expect(errField(dup, "code")).toBe("23505");
    expect(errField(dup, "constraint")).toBe("mcp_grants_consent_workspace_uq");
    expect(await insertGrant(s, randomUUID())).toMatchObject({ rowCount: 1 });
  });

  it("api_tokens: duplicate token_hash is rejected", async () => {
    const s = await seed();
    const h = hash();
    expect(await insertToken(s, h)).toMatchObject({ rowCount: 1 });
    const dup = await insertToken(s, h);
    expect(errField(dup, "code")).toBe("23505");
    expect(errField(dup, "constraint")).toBe("api_tokens_token_hash_unique");
  });

  it.each<[string, string | undefined]>([
    ["read", undefined],
    ["read_write", undefined],
    ["admin", "api_tokens_scope_chk"],
  ])("api_tokens scope %s", async (scope, constraint) => {
    const result = await insertToken(await seed(), hash(), scope);
    if (constraint === undefined) {
      expect(result).toMatchObject({ rowCount: 1 });
    } else {
      expect(errField(result, "code")).toBe("23514");
      expect(errField(result, "constraint")).toBe(constraint);
    }
  });

  it("deleting the workspace cascades to grants and tokens; the user is RESTRICTed", async () => {
    const s = await seed();
    await insertGrant(s, randomUUID());
    await insertToken(s, hash());
    const blocked = await pool().query(`DELETE FROM "user" WHERE id = $1`, [s.userId]).catch((e: unknown) => e);
    expect(errField(blocked, "code")).toBe("23503");
    await pool().query(`DELETE FROM workspaces WHERE id = $1`, [s.workspaceId]);
    for (const table of M6_TABLES) {
      const left = await pool().query(`SELECT 1 FROM ${table} WHERE workspace_id = $1`, [s.workspaceId]);
      expect(left.rowCount, table).toBe(0);
    }
  });
});
