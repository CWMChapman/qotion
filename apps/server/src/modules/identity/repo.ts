import { UserId } from "@tn/core/contracts";
import { eq } from "drizzle-orm";
import type { Db } from "../../db/client.ts";
import type { WriteTx } from "../../db/tx.ts";
import type { AuthUser } from "../../infra/auth/port.ts";
import { user } from "./tables.ts";

/** Sets the display name of one `user` row; `null` when no user has that id. */
export async function setUserName(db: Db | WriteTx, id: UserId, name: string): Promise<AuthUser | null> {
  const [row] = await db.orm
    .update(user)
    .set({ name })
    .where(eq(user.id, id))
    .returning({ id: user.id, email: user.email, name: user.name, image: user.image });
  if (row === undefined) return null;
  return { ...row, id: UserId.parse(row.id) };
}
