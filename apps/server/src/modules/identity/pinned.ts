import type { UserId } from "@tn/core/contracts";
import { AppError } from "../../errors.ts";
import { requireActor } from "../../http/request-ctx.ts";

/** The account pin of a `session` route: the device index and the user it must still belong to. */
export function pinnedAccount(req: Parameters<typeof requireActor>[0]): { index: number; userId: UserId } {
  const ctx = requireActor(req);
  if (ctx.actor.kind !== "user" || ctx.accountIndex === null) throw new AppError("ACCOUNT_REQUIRED");
  return { index: ctx.accountIndex, userId: ctx.actor.userId };
}
