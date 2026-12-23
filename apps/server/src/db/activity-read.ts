import { and, desc, eq, inArray, lt, notInArray, or, sql } from "drizzle-orm";
import type { WorkspaceId } from "@tn/core/contracts";
import type { Db } from "./client.ts";
import { activity } from "./tables.ts";

/** The activity columns a reader needs; `actorId` is `"system"` for the system actor, never a user id. */
export type ActivityRecord = {
  seq: number;
  at: Date;
  verb: string;
  targetType: string;
  targetId: string;
  actorId: string;
  actorKind: "user" | "agent" | "system";
  actorClientId: string | null;
  event: unknown;
};

export type ActivityTargetQuery = {
  workspaceId: WorkspaceId;
  targetTypes: readonly string[];
  targetId: string;
  /** Exclusive upper bound on `seq`: only entries older than this sequence number. */
  before?: number;
  limit: number;
  /** Verbs left out of the target's entries (housekeeping rows). */
  excludeVerbs?: readonly string[];
  /** Also return the `comment.created` entries of these comments (their target is the comment, not the page). */
  commentIds?: readonly string[];
};

function actorKindOf(value: string): ActivityRecord["actorKind"] {
  if (value === "user" || value === "agent" || value === "system") return value;
  throw new Error(`activity: unknown actor_kind ${value}`);
}

/** Activity of one target (a page or a row) plus the given comments, newest first. Workspace-scoped. */
export async function listActivityForTarget(db: Db, query: ActivityTargetQuery): Promise<ActivityRecord[]> {
  const ofTarget = and(
    inArray(activity.targetType, [...query.targetTypes]),
    eq(activity.targetId, query.targetId),
    ...(query.excludeVerbs === undefined ? [] : [notInArray(activity.verb, [...query.excludeVerbs])]),
  );
  // By target id, so `activity_target_idx` serves it; one array parameter however many comments there are.
  const ofComments =
    query.commentIds === undefined || query.commentIds.length === 0
      ? undefined
      : and(
          eq(activity.targetType, "comment"),
          sql`${activity.targetId} = ANY(${sql.param([...query.commentIds])}::text[])`,
          eq(activity.verb, "comment.created"),
        );
  const filters = [
    eq(activity.workspaceId, query.workspaceId),
    or(ofTarget, ofComments),
    ...(query.before === undefined ? [] : [lt(activity.seq, query.before)]),
  ];
  const rows = await db.orm
    .select({
      seq: activity.seq,
      at: activity.at,
      verb: activity.verb,
      targetType: activity.targetType,
      targetId: activity.targetId,
      actorId: activity.actorId,
      actorKind: activity.actorKind,
      actorClientId: activity.actorClientId,
      event: activity.event,
    })
    .from(activity)
    .where(and(...filters))
    .orderBy(desc(activity.seq))
    .limit(query.limit);
  return rows.map((row) => ({ ...row, actorKind: actorKindOf(row.actorKind) }));
}
