import { z } from "zod";
import {
  CommentEvent,
  DbEvent,
  PageEvent,
  StoredEvent,
  TeamId,
  UserId,
  WORKSPACE_WIDE_EVENTS,
  type WorkspaceId,
} from "@tn/core/contracts";
import type { ReplayActivityRow } from "../../db/activity-replay.ts";

const WireEvent = z.union([PageEvent, DbEvent, CommentEvent]);
export type WireEvent = z.infer<typeof WireEvent>;

export interface ProjectEventOpts {
  prev?: number;
  includeClientMutationId?: boolean;
  onInvalid?: (reason: unknown) => void;
}

type Envelope = {
  type: "event";
  seq: number;
  prev: number;
  at: string;
  workspaceId: WorkspaceId;
  actor: { kind: "user" | "agent" | "system"; id: UserId | null; clientId?: string };
  clientMutationId?: string;
};

function buildActor(
  row: ReplayActivityRow,
  onInvalid?: (reason: unknown) => void,
): Envelope["actor"] | null {
  if (row.actorKind === "system") return { kind: "system", id: null };
  const uid = UserId.safeParse(row.actorId);
  if (!uid.success) {
    onInvalid?.(uid.error);
    return null;
  }
  return {
    kind: row.actorKind,
    id: uid.data,
    ...(row.actorClientId === null ? {} : { clientId: row.actorClientId }),
  };
}

function buildFullEvent(base: Envelope, stored: StoredEvent, teamId: TeamId): WireEvent | null {
  const raw =
    stored.event === "page.created"
      ? { ...base, ...stored, teamId, title: stored.title ?? "" }
      : { ...base, ...stored, teamId };
  const parsed = WireEvent.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function projectMovedLeft(opts: {
  base: Envelope;
  stored: Extract<StoredEvent, { event: "page.moved" }>;
  row: ReplayActivityRow;
  visibleTeamIds: ReadonlySet<TeamId>;
}): PageEvent | null {
  const { base, stored, row, visibleTeamIds } = opts;
  const fromTeamId = row.fromTeamId ?? stored.fromTeamId;
  if (fromTeamId === undefined || fromTeamId === null || !visibleTeamIds.has(fromTeamId)) return null;
  const left = PageEvent.safeParse({
    ...base,
    teamId: fromTeamId,
    event: "page.left",
    pageId: stored.pageId,
    pageIds: stored.movedIds,
  });
  return left.success ? left.data : null;
}

/**
 * Projects a stored activity row for a recipient who can see `visibleTeamIds`.
 * Fail-closed: unparseable events, null-team non-workspace-wide events, and hidden teams return null.
 */
export function projectEvent(
  row: ReplayActivityRow,
  visibleTeamIds: ReadonlySet<TeamId>,
  opts: ProjectEventOpts = {},
): WireEvent | null {
  const parsedStored = StoredEvent.safeParse(row.event);
  if (!parsedStored.success) {
    opts.onInvalid?.(parsedStored.error);
    return null;
  }
  const stored = parsedStored.data;
  if (row.teamId === null || stored.teamId === null) {
    if (!WORKSPACE_WIDE_EVENTS.includes(stored.event)) return null;
    return null;
  }

  const actor = buildActor(row, opts.onInvalid);
  if (actor === null) return null;

  const base: Envelope = {
    type: "event",
    seq: row.seq,
    prev: opts.prev ?? 0,
    at: row.at.toISOString(),
    workspaceId: row.workspaceId,
    actor,
    ...(opts.includeClientMutationId === true ? { clientMutationId: row.clientMutationId } : {}),
  };

  if (visibleTeamIds.has(stored.teamId)) return buildFullEvent(base, stored, stored.teamId);
  if (stored.event === "page.moved") return projectMovedLeft({ base, stored, row, visibleTeamIds });
  return null;
}
