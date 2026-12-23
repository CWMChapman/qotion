import { UserId } from "@tn/core/contracts";
import { eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../../db/client.ts";
import type { WriteTx } from "../../db/tx.ts";
import type { AuthUser } from "../../infra/auth/port.ts";
import { user } from "./tables.ts";

/** Stored `user` row as the identity module exposes it; `AuthUser` (the port type) stays unchanged. */
export type UserRecord = AuthUser & { emailVerified: boolean };

/** Rows for the given ids, in input order. Unknown ids are skipped; duplicates are returned as given. */
export async function getUsersByIds(db: Db | Pick<Db, "orm"> | WriteTx, ids: UserId[]): Promise<UserRecord[]> {
  if (ids.length === 0) return [];
  const rows = await db.orm
    .select({
      id: user.id,
      email: user.email,
      name: user.name,
      image: user.image,
      emailVerified: user.emailVerified,
    })
    .from(user)
    .where(inArray(user.id, ids));
  const byId = new Map(rows.map((row) => [row.id, row]));
  const found: UserRecord[] = [];
  for (const id of ids) {
    const row = byId.get(id);
    if (row !== undefined) found.push({ ...row, id: UserId.parse(row.id) });
  }
  return found;
}

/** Case-insensitive email lookup; `null` when no user has that email. */
export async function findUserByEmail(db: Db | WriteTx, email: string): Promise<AuthUser | null> {
  const [row] = await db.orm
    .select({ id: user.id, email: user.email, name: user.name, image: user.image })
    .from(user)
    .where(eq(sql`lower(${user.email})`, email.toLowerCase()))
    .limit(1);
  if (row === undefined) return null;
  return { ...row, id: UserId.parse(row.id) };
}
