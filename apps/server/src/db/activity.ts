import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { TeamId, WorkspaceId } from "@tn/core/contracts";
import type { BusMessage } from "../infra/bus/port.ts";
import { activity } from "./tables.ts";
import type { WriteTx } from "./tx.ts";

/** The stored event shape (ids + small fields only; never the bus payload). */
export type StoredEventJson = { v: number; event: string } & Record<string, unknown>;

export type ActivityInput = {
  verb: string;
  targetType: string;
  targetId: string;
  teamId?: TeamId;
  /** On page.moved: the team the page left. */
  fromTeamId?: TeamId;
  /** The event is deliberately workspace-wide (no team audience); otherwise `event` requires `teamId`. */
  workspaceWide?: true;
  event?: StoredEventJson;
  diff?: { v: number } & Record<string, unknown>;
};

export type ActivityRow = Omit<ActivityInput, "workspaceWide"> & {
  id: string;
  seq: number;
  workspaceId: WorkspaceId;
  actorId: string;
  actorKind: "user" | "agent" | "system";
  actorClientId: string | null;
  clientMutationId: string;
  requestId: string;
  at: Date;
};

const EventJson = z.looseObject({ v: z.number(), event: z.string() });
const DiffJson = z.looseObject({ v: z.number() });

type ActivityDbRow = typeof activity.$inferSelect;

function toRow(r: ActivityDbRow): ActivityRow {
  const kind = r.actorKind;
  if (kind !== "user" && kind !== "agent" && kind !== "system") {
    throw new Error(`activity ${r.id}: unknown actor_kind ${kind}`);
  }
  return {
    id: r.id,
    seq: r.seq,
    workspaceId: WorkspaceId.parse(r.workspaceId),
    actorId: r.actorId,
    actorKind: kind,
    actorClientId: r.actorClientId,
    clientMutationId: r.clientMutationId,
    requestId: r.requestId,
    at: r.at,
    verb: r.verb,
    targetType: r.targetType,
    targetId: r.targetId,
    ...(r.teamId === null ? {} : { teamId: TeamId.parse(r.teamId) }),
    ...(r.fromTeamId === null ? {} : { fromTeamId: TeamId.parse(r.fromTeamId) }),
    ...(r.event === null ? {} : { event: EventJson.parse(r.event) }),
    ...(r.diff === null ? {} : { diff: DiffJson.parse(r.diff) }),
  };
}

export async function insertActivity(tx: WriteTx, row: ActivityRow): Promise<void> {
  await tx.orm.insert(activity).values({
    id: row.id,
    seq: row.seq,
    workspaceId: row.workspaceId,
    teamId: row.teamId ?? null,
    fromTeamId: row.fromTeamId ?? null,
    actorId: row.actorId,
    actorKind: row.actorKind,
    actorClientId: row.actorClientId,
    clientMutationId: row.clientMutationId,
    verb: row.verb,
    targetType: row.targetType,
    targetId: row.targetId,
    diff: row.diff ?? null,
    event: row.event ?? null,
    requestId: row.requestId,
    at: row.at,
  });
}

/** The row this actor already wrote under `clientMutationId` in this workspace, if any. */
// eslint-disable-next-line max-params -- signature is the frozen contract other modules call
export async function findByMutation(
  tx: WriteTx,
  workspaceId: WorkspaceId,
  actorId: string,
  clientMutationId: string,
): Promise<ActivityRow | null> {
  const rows = await tx.orm
    .select()
    .from(activity)
    .where(
      and(
        eq(activity.workspaceId, workspaceId),
        eq(activity.actorId, actorId),
        eq(activity.clientMutationId, clientMutationId),
      ),
    )
    .limit(1);
  const found = rows[0];
  return found === undefined ? null : toRow(found);
}

export function toBusMessage(row: ActivityRow): BusMessage {
  return {
    workspaceId: row.workspaceId,
    teamId: row.teamId ?? null,
    seq: row.seq,
    activityId: row.id,
    verb: row.verb,
    targetType: row.targetType,
    targetId: row.targetId,
    actorId: row.actorId,
    actorKind: row.actorKind,
    clientMutationId: row.clientMutationId,
    at: row.at.toISOString(),
    // Ids + small fields only: a title of up to 2,000 chars would break the NOTIFY limit. Consumers re-read by seq.
    event: null,
  };
}

/** Strips `title` and `changed.title` from the stored events of the given targets (delete / purge tombstone). */
export async function redactActivityTitles(tx: WriteTx, workspaceId: WorkspaceId, pageIds: readonly string[]): Promise<void> {
  if (pageIds.length === 0) return;
  await tx.client.query(
    `UPDATE activity
        SET event = CASE
          WHEN jsonb_typeof(event->'changed') = 'object' THEN (event - 'title') #- '{changed,title}'
          ELSE event - 'title'
        END
      WHERE workspace_id = $1 AND event IS NOT NULL
        AND (target_id = ANY($2::text[]) OR event->>'pageId' = ANY($2::text[]) OR (event->'pageIds') ?| $2::text[])`,
    [workspaceId, pageIds],
  );
}
