import type { UserId } from "@tn/core/contracts";
import { and, count, eq, gte, sql } from "drizzle-orm";
import type { Db } from "../../../db/client.ts";
import { notifications } from "../tables.ts";

export const RECIPIENT_HOURLY_CAP = 20;
export const ACTOR_HOURLY_CAP = 10;
const ONE_HOUR_MS = 60 * 60 * 1000;

const lastThrottleLogAt = new Map<string, number>();

/** True at most once per hour per key, so a capped recipient does not flood the logs. */
export function throttleLogDue(key: string, now: Date): boolean {
  const ts = now.getTime();
  const prev = lastThrottleLogAt.get(key);
  if (prev !== undefined && ts - prev < ONE_HOUR_MS) return false;
  lastThrottleLogAt.set(key, ts);
  return true;
}

export type DeliveryChannel = "push" | "email";

export interface UnderCapInput {
  userId: UserId;
  actorId: UserId | null;
  channel: DeliveryChannel;
  now: Date;
}

/**
 * Checks whether a recipient is under the rolling-hour delivery caps:
 * at most 20 immediate deliveries per recipient per hour, and at most 10 from any single actor.
 */
export async function underCap(
  db: Pick<Db, "orm">,
  input: UnderCapInput,
): Promise<boolean> {
  const since = new Date(input.now.getTime() - ONE_HOUR_MS);
  const tsCol = input.channel === "push" ? notifications.pushedAt : notifications.emailedAt;

  const [row] = await db.orm
    .select({
      total: count(),
      byActor:
        input.actorId === null
          ? sql<number>`0`
          : sql<number>`count(*) filter (where ${notifications.payload}->>'actorId' = ${input.actorId})::int`,
    })
    .from(notifications)
    .where(and(eq(notifications.userId, input.userId), gte(tsCol, since)));

  const total = Number(row?.total ?? 0);
  if (total >= RECIPIENT_HOURLY_CAP) return false;

  if (input.actorId !== null) {
    const byActor = Number(row?.byActor ?? 0);
    if (byActor >= ACTOR_HOURLY_CAP) return false;
  }

  return true;
}
