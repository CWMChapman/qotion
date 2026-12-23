import { ApiTokenScope, UserId, WorkspaceId } from "@tn/core/contracts";
import { and, asc, count, eq, inArray, isNull, lt, or } from "drizzle-orm";
import type { Scoped, ScopedRead } from "../../../db/scoped.ts";
import type { Conn } from "../repo.ts";
import { apiTokens } from "../tables.ts";

export type ApiTokenRow = {
  id: string;
  workspaceId: WorkspaceId;
  userId: UserId;
  name: string;
  prefix: string;
  tokenHash: string;
  scope: ApiTokenScope;
  expiresAt: Date | null;
  lastUsedAt: Date | null;
  createdAt: Date;
  revokedAt: Date | null;
};

type ApiTokenDbRow = typeof apiTokens.$inferSelect;

function toRow(r: ApiTokenDbRow): ApiTokenRow {
  return {
    id: r.id,
    workspaceId: WorkspaceId.parse(r.workspaceId),
    userId: UserId.parse(r.userId),
    name: r.name,
    prefix: r.prefix,
    tokenHash: r.tokenHash,
    scope: ApiTokenScope.parse(r.scope),
    expiresAt: r.expiresAt,
    lastUsedAt: r.lastUsedAt,
    createdAt: r.createdAt,
    revokedAt: r.revokedAt,
  };
}

export type NewApiToken = {
  id: string;
  userId: UserId;
  name: string;
  prefix: string;
  tokenHash: string;
  scope: ApiTokenScope;
  expiresAt: Date | null;
  createdAt: Date;
};

export async function insertToken(s: Scoped, input: NewApiToken): Promise<ApiTokenRow> {
  const [row] = await s.tx.orm
    .insert(apiTokens)
    .values({
      id: input.id,
      workspaceId: s.workspaceId,
      userId: input.userId,
      name: input.name,
      prefix: input.prefix,
      tokenHash: input.tokenHash,
      scope: input.scope,
      expiresAt: input.expiresAt,
      createdAt: input.createdAt,
    })
    .returning();
  if (row === undefined) throw new Error("insertToken: insert returned no row");
  return toRow(row);
}

export async function findTokenById(s: Scoped, tokenId: string): Promise<ApiTokenRow | null> {
  const [row] = await s.tx.orm
    .select()
    .from(apiTokens)
    .where(and(eq(apiTokens.workspaceId, s.workspaceId), eq(apiTokens.id, tokenId)))
    .limit(1);
  return row === undefined ? null : toRow(row);
}

export async function listActive(s: ScopedRead, userId: UserId): Promise<ApiTokenRow[]> {
  const rows = await s.orm
    .select()
    .from(apiTokens)
    .where(and(eq(apiTokens.workspaceId, s.workspaceId), eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)))
    .orderBy(asc(apiTokens.createdAt), asc(apiTokens.id));
  return rows.map(toRow);
}

export async function listActiveInTx(s: Scoped, userId: UserId): Promise<ApiTokenRow[]> {
  const rows = await s.tx.orm
    .select()
    .from(apiTokens)
    .where(and(eq(apiTokens.workspaceId, s.workspaceId), eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)))
    .orderBy(asc(apiTokens.createdAt), asc(apiTokens.id));
  return rows.map(toRow);
}

export async function countActive(s: Scoped, userId: UserId): Promise<number> {
  const [row] = await s.tx.orm
    .select({ value: count() })
    .from(apiTokens)
    .where(and(eq(apiTokens.workspaceId, s.workspaceId), eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)));
  return Number(row?.value ?? 0);
}

export async function revokeToken(
  s: Scoped,
  input: { tokenId: string; userId: UserId; revokedAt: Date },
): Promise<ApiTokenRow | null> {
  const [row] = await s.tx.orm
    .update(apiTokens)
    .set({ revokedAt: input.revokedAt })
    .where(
      and(
        eq(apiTokens.workspaceId, s.workspaceId),
        eq(apiTokens.id, input.tokenId),
        eq(apiTokens.userId, input.userId),
        isNull(apiTokens.revokedAt),
      ),
    )
    .returning();
  return row === undefined ? null : toRow(row);
}

/** Unscoped: a bearer PAT carries no workspace id, so auth resolves it by SHA-256 hash. */
export async function findByHash(db: Conn, tokenHash: string): Promise<ApiTokenRow | null> {
  const [row] = await db.orm.select().from(apiTokens).where(eq(apiTokens.tokenHash, tokenHash)).limit(1);
  return row === undefined ? null : toRow(row);
}

const TOUCH_INTERVAL_MS = 60_000;

/** Updates `last_used_at` only when null or older than 60 s. */
export async function touchLastUsed(db: Conn, tokenId: string, now: Date): Promise<void> {
  const cutoff = new Date(now.getTime() - TOUCH_INTERVAL_MS);
  await db.orm
    .update(apiTokens)
    .set({ lastUsedAt: now })
    .where(and(eq(apiTokens.id, tokenId), or(isNull(apiTokens.lastUsedAt), lt(apiTokens.lastUsedAt, cutoff))));
}

/** Revokes all active tokens of a member in the scoped workspace; returns the revoked rows. */
export async function revokeForMember(s: Scoped, userId: UserId, revokedAt: Date): Promise<ApiTokenRow[]> {
  const rows = await s.tx.orm
    .update(apiTokens)
    .set({ revokedAt })
    .where(and(eq(apiTokens.workspaceId, s.workspaceId), eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)))
    .returning();
  return rows.map(toRow);
}

/** Revokes every active token of the workspace (workspace delete). */
export async function revokeAllForWorkspace(db: Conn, workspaceId: WorkspaceId, now: Date): Promise<number> {
  const rows = await db.orm
    .update(apiTokens)
    .set({ revokedAt: now })
    .where(and(eq(apiTokens.workspaceId, workspaceId), isNull(apiTokens.revokedAt)))
    .returning({ id: apiTokens.id });
  return rows.length;
}

/** Resolves token names by id (including revoked tokens, for activity history). */
export async function findNamesByIds(db: Conn, tokenIds: string[]): Promise<Map<string, string>> {
  if (tokenIds.length === 0) return new Map();
  const rows = await db.orm
    .select({ id: apiTokens.id, name: apiTokens.name })
    .from(apiTokens)
    .where(inArray(apiTokens.id, tokenIds));
  return new Map(rows.map((r) => [r.id, r.name]));
}
