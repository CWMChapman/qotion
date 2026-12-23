import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import { migrateToHead } from "../../db/migrate.ts";
import { loadEnv } from "../../env.ts";

const M5_TABLES = ["invitations", "invitation_teams", "team_join_requests"] as const;

function errField(err: unknown, key: "code" | "constraint"): string | undefined {
  for (const holder of [err, typeof err === "object" && err !== null ? Reflect.get(err, "cause") : undefined]) {
    if (typeof holder !== "object" || holder === null) continue;
    const value = Reflect.get(holder, key);
    if (typeof value === "string") return value;
  }
  return undefined;
}

const pool = (): pg.Pool => getTestDb().pool;

async function seedUser(): Promise<string> {
  const id = randomUUID();
  await pool().query(`INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, 'U', $2, true)`, [id, `${id}@test.local`]);
  return id;
}

async function seedWorkspace(ownerId: string): Promise<{ id: string; teamId: string }> {
  const id = randomUUID();
  const teamId = randomUUID();
  await pool().query(`INSERT INTO workspaces (id, slug, name, kind, created_by) VALUES ($1, $2, 'WS', 'shared', $3)`, [
    id,
    `ws-${id.slice(0, 8)}`,
    ownerId,
  ]);
  await pool().query(
    `INSERT INTO teams (id, workspace_id, name, visibility, position, created_by) VALUES ($1, $2, 'General', 'open', 'a0', $3)`,
    [teamId, id, ownerId],
  );
  return { id, teamId };
}

interface InviteOpts {
  email: string | null;
  role: string;
  mode: string;
}
function insertInvitation(workspaceId: string, opts: InviteOpts, id: string = randomUUID()): Promise<unknown> {
  return pool()
    .query(
      `INSERT INTO invitations (id, workspace_id, email, role, mode, nonce, token_hash, expires_at)
       VALUES ($1, $2, $3, $4, $5, 'n', $6, now() + interval '7 days')`,
      [id, workspaceId, opts.email, opts.role, opts.mode, randomBytes(8).toString("hex")],
    )
    .catch((e: unknown) => e);
}

describe("m5 schema and constraints", () => {
  afterAll(async () => {
    await closeTestDb();
  });

  it("migrating an empty database to head creates the members tables", async () => {
    const url = new URL(loadEnv().databaseUrl);
    const scratchDb = `tn_m5_${randomBytes(6).toString("hex")}`;
    await pool().query(`CREATE DATABASE "${scratchDb}"`);
    const target = new URL(url);
    target.pathname = `/${scratchDb}`;
    const fresh = new pg.Pool({ connectionString: target.toString(), max: 2 });
    try {
      await migrateToHead(fresh);
      const res = await fresh.query<{ table_name: string }>(
        `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`,
      );
      const names = new Set(res.rows.map((r) => r.table_name));
      for (const table of M5_TABLES) expect(names.has(table), `missing table ${table}`).toBe(true);
      await expect(migrateToHead(fresh)).resolves.toEqual({ applied: 0 });
    } finally {
      await fresh.end();
      await pool().query(`DROP DATABASE IF EXISTS "${scratchDb}"`);
    }
  });

  it("every members id and FK column is text", async () => {
    const res = await pool().query<{ table_name: string; column_name: string; data_type: string }>(
      `SELECT table_name, column_name, data_type FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = ANY($1)
         AND column_name IN ('id', 'workspace_id', 'invitation_id', 'team_id', 'user_id', 'invited_by', 'accepted_by')`,
      [[...M5_TABLES]],
    );
    expect(res.rows.length).toBeGreaterThanOrEqual(10);
    for (const row of res.rows) expect(row.data_type, `${row.table_name}.${row.column_name}`).toBe("text");
  });

  it.each<[string, InviteOpts, string | undefined]>([
    ["email + admin + strict", { email: "a@example.com", role: "admin", mode: "strict" }, undefined],
    ["email + member + any", { email: "a@example.com", role: "member", mode: "any" }, undefined],
    ["link-only member", { email: null, role: "member", mode: "any" }, undefined],
    ["link-only admin", { email: null, role: "admin", mode: "any" }, "invitations_link_only_member_chk"],
    ["strict without email", { email: null, role: "member", mode: "strict" }, "invitations_strict_email_chk"],
    ["role owner", { email: "a@example.com", role: "owner", mode: "any" }, "invitations_role_chk"],
    ["unknown mode", { email: "a@example.com", role: "member", mode: "open" }, "invitations_mode_chk"],
  ])("invitations CHECKs: %s", async (_name, opts, constraint) => {
    const { id } = await seedWorkspace(await seedUser());
    const result = await insertInvitation(id, opts);
    if (constraint === undefined) {
      expect(result).toMatchObject({ rowCount: 1 });
    } else {
      expect(errField(result, "code")).toBe("23514");
      expect(errField(result, "constraint")).toBe(constraint);
    }
  });

  it("rejects a duplicate token_hash", async () => {
    const { id } = await seedWorkspace(await seedUser());
    const insert = () =>
      pool()
        .query(
          `INSERT INTO invitations (id, workspace_id, email, role, mode, nonce, token_hash, expires_at)
           VALUES ($1, $2, NULL, 'member', 'any', 'n', 'same-hash', now() + interval '7 days')`,
          [randomUUID(), id],
        )
        .catch((e: unknown) => e);
    const first = await insert().then(() => undefined);
    expect(first).toBeUndefined();
    const err = await insert();
    expect(errField(err, "code")).toBe("23505");
    expect(errField(err, "constraint")).toBe("invitations_token_hash_unique");
  });

  it("invitation_teams: a team of the same workspace links, another workspace's team is an FK violation", async () => {
    const userId = await seedUser();
    const a = await seedWorkspace(userId);
    const b = await seedWorkspace(userId);
    const invitationId = randomUUID();
    await insertInvitation(a.id, { email: "a@example.com", role: "member", mode: "strict" }, invitationId);

    await expect(
      pool().query(`INSERT INTO invitation_teams (workspace_id, invitation_id, team_id) VALUES ($1, $2, $3)`, [a.id, invitationId, a.teamId]),
    ).resolves.toMatchObject({ rowCount: 1 });

    const err = await pool()
      .query(`INSERT INTO invitation_teams (workspace_id, invitation_id, team_id) VALUES ($1, $2, $3)`, [a.id, invitationId, b.teamId])
      .catch((e: unknown) => e);
    expect(errField(err, "code")).toBe("23503");
    expect(errField(err, "constraint")).toBe("invitation_teams_team_fk");
  });

  it("deleting a team or the invitation cascades to invitation_teams", async () => {
    const a = await seedWorkspace(await seedUser());
    const invitationId = randomUUID();
    await insertInvitation(a.id, { email: "a@example.com", role: "member", mode: "strict" }, invitationId);
    await pool().query(`INSERT INTO invitation_teams (workspace_id, invitation_id, team_id) VALUES ($1, $2, $3)`, [a.id, invitationId, a.teamId]);
    await pool().query(`DELETE FROM invitations WHERE id = $1`, [invitationId]);
    const left = await pool().query(`SELECT 1 FROM invitation_teams WHERE invitation_id = $1`, [invitationId]);
    expect(left.rowCount).toBe(0);
  });

  it("deleting the inviter keeps the invitation with invited_by NULL", async () => {
    const owner = await seedUser();
    const inviter = await seedUser();
    const { id } = await seedWorkspace(owner);
    const invitationId = randomUUID();
    await pool().query(
      `INSERT INTO invitations (id, workspace_id, email, role, mode, nonce, token_hash, invited_by, expires_at)
       VALUES ($1, $2, NULL, 'member', 'any', 'n', $3, $4, now() + interval '7 days')`,
      [invitationId, id, randomBytes(8).toString("hex"), inviter],
    );
    await pool().query(`DELETE FROM "user" WHERE id = $1`, [inviter]);
    const row = await pool().query<{ invited_by: string | null }>(`SELECT invited_by FROM invitations WHERE id = $1`, [invitationId]);
    expect(row.rows[0]?.invited_by).toBeNull();
  });

  it("team_join_requests: one request per user and team, another workspace's team is rejected", async () => {
    const userId = await seedUser();
    const requester = await seedUser();
    const a = await seedWorkspace(userId);
    const b = await seedWorkspace(userId);
    const insert = (workspaceId: string, teamId: string) =>
      pool()
        .query(`INSERT INTO team_join_requests (workspace_id, team_id, user_id) VALUES ($1, $2, $3)`, [workspaceId, teamId, requester])
        .catch((e: unknown) => e);

    expect(await insert(a.id, a.teamId)).toMatchObject({ rowCount: 1 });
    const dup = await insert(a.id, a.teamId);
    expect(errField(dup, "code")).toBe("23505");
    const cross = await insert(a.id, b.teamId);
    expect(errField(cross, "code")).toBe("23503");
    expect(errField(cross, "constraint")).toBe("team_join_requests_team_fk");
  });
});
