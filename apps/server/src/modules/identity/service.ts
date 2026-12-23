import type { UpdateMeRequest, UserId } from "@tn/core/contracts";
import type { Db } from "../../db/client.ts";
import { runInTx } from "../../db/tx.ts";
import { AppError } from "../../errors.ts";
import type { AuthUser } from "../../infra/auth/port.ts";
import { setUserName } from "./repo.ts";

export interface ProfileDeps {
  db: Db;
}

/** The signed-in user's own profile. Callers verify the session first; this only writes the row. */
export function createProfileService(deps: ProfileDeps) {
  return {
    /** One transaction. Emits no event: member lists read the live `user` row. NOT_FOUND if the row is gone. */
    async updateName(userId: UserId, input: UpdateMeRequest): Promise<AuthUser> {
      const updated = await runInTx(deps.db.pool, (tx) => setUserName(tx, userId, input.name));
      if (updated === null) throw new AppError("NOT_FOUND");
      return updated;
    },
  };
}

export type ProfileService = ReturnType<typeof createProfileService>;
