import type { WriteTx } from "../../db/tx.ts";
import type { Db } from "../../db/client.ts";
import { newId } from "../../ids.ts";
import type { AuthUser } from "../../infra/auth/port.ts";
import { user } from "./tables.ts";
import { UserId } from "@tn/core/contracts";

/** Test-only: inserts a `user` row directly, bypassing Better Auth. */
export async function seedUser(
  db: Db | WriteTx,
  input: { email: string; name: string; emailVerified?: boolean },
): Promise<AuthUser> {
  const [row] = await db.orm
    .insert(user)
    .values({
      id: newId(),
      email: input.email,
      name: input.name,
      emailVerified: input.emailVerified ?? false,
    })
    .returning({ id: user.id, email: user.email, name: user.name, image: user.image });
  if (row === undefined) throw new Error("seedUser: insert returned no row");
  return { ...row, id: UserId.parse(row.id) };
}
