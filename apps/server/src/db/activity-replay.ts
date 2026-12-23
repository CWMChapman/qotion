import { and, asc, eq, gt, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { TeamId, WorkspaceId } from "@tn/core/contracts";
import type { Db } from "./client.ts";
import { activity, installMeta, workspaceCounters } from "./tables.ts";

export interface ReplayActivityRow {
  seq: number;
  workspaceId: WorkspaceId;
  teamId: TeamId | null;
  fromTeamId: TeamId | null;
  actorId: string;
  actorKind: "user" | "agent" | "system";
  actorClientId: string | null;
  clientMutationId: string;
  at: Date;
  event: unknown;
}

export interface ReadActivitySinceOpts {
  workspaceId: WorkspaceId;
  since: number;
  teamIds: readonly TeamId[];
  limit?: number;
}

type ActivitySelect = {
  seq: number;
  workspaceId: string;
  teamId: string | null;
  fromTeamId: string | null;
  actorId: string;
  actorKind: string;
  actorClientId: string | null;
  clientMutationId: string;
  at: Date;
  event: unknown;
};

const REPLAY_COLUMNS = {
  seq: activity.seq,
  workspaceId: activity.workspaceId,
  teamId: activity.teamId,
  fromTeamId: activity.fromTeamId,
  actorId: activity.actorId,
  actorKind: activity.actorKind,
  actorClientId: activity.actorClientId,
  clientMutationId: activity.clientMutationId,
  at: activity.at,
  event: activity.event,
};

function toReplayRow(r: ActivitySelect): ReplayActivityRow {
  const kind = r.actorKind;
  if (kind !== "user" && kind !== "agent" && kind !== "system") {
    throw new Error(`activity seq=${r.seq}: unknown actor_kind ${kind}`);
  }
  return {
    seq: r.seq,
    workspaceId: WorkspaceId.parse(r.workspaceId),
    teamId: r.teamId === null ? null : TeamId.parse(r.teamId),
    fromTeamId: r.fromTeamId === null ? null : TeamId.parse(r.fromTeamId),
    actorId: r.actorId,
    actorKind: kind,
    actorClientId: r.actorClientId,
    clientMutationId: r.clientMutationId,
    at: r.at,
    event: r.event,
  };
}

/**
 * Reads activity rows with an `event` payload after `since` that could be visible to `teamIds`
 * (matching `team_id`, `from_team_id`, or null `team_id` — which `projectEvent` filters fail-closed).
 */
export async function readActivitySince(
  db: Pick<Db, "orm">,
  opts: ReadActivitySinceOpts,
): Promise<ReplayActivityRow[]> {
  const limit = opts.limit ?? 10_001;
  const audienceFilter =
    opts.teamIds.length === 0
      ? isNull(activity.teamId)
      : or(
          inArray(activity.teamId, [...opts.teamIds]),
          inArray(activity.fromTeamId, [...opts.teamIds]),
          isNull(activity.teamId),
        );

  const rows = await db.orm
    .select(REPLAY_COLUMNS)
    .from(activity)
    .where(
      and(
        eq(activity.workspaceId, opts.workspaceId),
        gt(activity.seq, opts.since),
        isNotNull(activity.event),
        audienceFilter,
      ),
    )
    .orderBy(asc(activity.seq))
    .limit(limit);

  return rows.map(toReplayRow);
}

/** Reads a single activity row with a non-null `event` by `(workspaceId, seq)`. */
export async function readActivityBySeq(
  db: Pick<Db, "orm">,
  workspaceId: WorkspaceId,
  seq: number,
): Promise<ReplayActivityRow | null> {
  const rows = await db.orm
    .select(REPLAY_COLUMNS)
    .from(activity)
    .where(and(eq(activity.workspaceId, workspaceId), eq(activity.seq, seq), isNotNull(activity.event)))
    .limit(1);
  const found = rows[0];
  return found === undefined ? null : toReplayRow(found);
}

/** Timestamp of the activity row at `(workspaceId, seq)`, or null if absent. */
export async function readSeqAt(
  db: Pick<Db, "orm">,
  workspaceId: WorkspaceId,
  seq: number,
): Promise<Date | null> {
  const rows = await db.orm
    .select({ at: activity.at })
    .from(activity)
    .where(and(eq(activity.workspaceId, workspaceId), eq(activity.seq, seq)))
    .limit(1);
  return rows[0]?.at ?? null;
}

/** Highest committed `seq` for `workspaceId` (0 if the workspace has no writes yet). */
export async function maxSeq(db: Pick<Db, "orm">, workspaceId: WorkspaceId): Promise<number> {
  const rows = await db.orm
    .select({ seq: workspaceCounters.seq })
    .from(workspaceCounters)
    .where(eq(workspaceCounters.workspaceId, workspaceId))
    .limit(1);
  return rows[0]?.seq ?? 0;
}

/** Returns the singleton install epoch from `install_meta`. */
export async function installEpoch(db: Pick<Db, "orm">): Promise<string> {
  const rows = await db.orm
    .select({ epoch: installMeta.epoch })
    .from(installMeta)
    .where(eq(installMeta.id, 1))
    .limit(1);
  const row = rows[0];
  if (row === undefined) throw new Error("install_meta row (id=1) is missing");
  return row.epoch;
}
