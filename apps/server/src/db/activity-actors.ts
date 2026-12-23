import { and, eq, gte, inArray } from "drizzle-orm";
import { TeamId, UserId, WorkspaceId } from "@tn/core/contracts";
import type { Db } from "./client.ts";
import { activity } from "./tables.ts";

export interface ActivityById {
  id: string;
  verb: string;
  actorId: string;
  actorKind: "user" | "agent" | "system";
  targetId: string;
  teamId: TeamId | null;
  diff: unknown;
  event: unknown;
  at: Date;
}

export interface GetActivityByIdOpts {
  workspaceId: WorkspaceId;
  activityId: string;
}

export interface RecentActorIdsOpts {
  workspaceId: WorkspaceId;
  targetId: string;
  since: Date;
}

/** One activity row of a workspace with its stored `diff` and `event`; null when missing or in another workspace. */
export async function getActivityById(db: Pick<Db, "orm">, opts: GetActivityByIdOpts): Promise<ActivityById | null> {
  const rows = await db.orm
    .select()
    .from(activity)
    .where(and(eq(activity.workspaceId, opts.workspaceId), eq(activity.id, opts.activityId)))
    .limit(1);
  const r = rows[0];
  if (r === undefined) return null;
  const kind = r.actorKind;
  if (kind !== "user" && kind !== "agent" && kind !== "system") {
    throw new Error(`activity ${r.id}: unknown actor_kind ${kind}`);
  }
  return {
    id: r.id,
    verb: r.verb,
    actorId: r.actorId,
    actorKind: kind,
    targetId: r.targetId,
    teamId: r.teamId === null ? null : TeamId.parse(r.teamId),
    diff: r.diff,
    event: r.event,
    at: r.at,
  };
}

/** Distinct users (and agents' users) that acted on `targetId` since `since`; the system actor is excluded. */
export async function recentActorIds(db: Pick<Db, "orm">, opts: RecentActorIdsOpts): Promise<UserId[]> {
  const rows = await db.orm
    .selectDistinct({ actorId: activity.actorId })
    .from(activity)
    .where(
      and(
        eq(activity.workspaceId, opts.workspaceId),
        eq(activity.targetId, opts.targetId),
        gte(activity.at, opts.since),
        inArray(activity.actorKind, ["user", "agent"]),
      ),
    );
  return rows.map((r) => UserId.parse(r.actorId));
}
