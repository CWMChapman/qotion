import type { z } from "zod";
import { CommentsBlocksMovedV1 } from "./comments-blocks-moved.ts";
import { CommentsPurgeOrphansV1 } from "./comments-purge-orphans.ts";
import { DailyDigestV1 } from "./daily-digest.ts";
import { DailyDigestTickV1 } from "./daily-digest-tick.ts";
import { DeriveBlocksPayload } from "./derive-blocks.ts";
import { DeriveEmbedsV1 } from "./derive-embeds.ts";
import { DeriveRowSearchV1 } from "./derive-row-search.ts";
import { FileGcPayload } from "./file-gc.ts";
import { FileThumbnailPayload } from "./file-thumbnail.ts";
import { NotificationsPurgeOrphansV1 } from "./notifications-purge-orphans.ts";
import { NotifyActivityV1 } from "./notify-activity.ts";
import { NotifyAssignedV1 } from "./notify-assigned.ts";
import { NotifyEmailV1 } from "./notify-email.ts";
import { NotifyMentionsV1 } from "./notify-mentions.ts";
import { NotifyPushV1 } from "./notify-push.ts";
import { PurgeTrashPayload } from "./purge-trash.ts";
import { PurgeWorkspacesV1 } from "./purge-workspaces.ts";
import { RelationPairV1 } from "./relation-pair.ts";
import { RelationSyncV1 } from "./relation-sync.ts";
import { SendInviteEmailV1 } from "./send-invite-email.ts";
import { SweepOrphanInlineV1 } from "./sweep-orphan-inline.ts";

// The single job-contract registry: name -> payload schema. New entries are appended here. Payloads
// carry `v` and are upgraded in their parseX, never rewritten in the queue (team-notes-coding §5).
export const JOB_PAYLOADS = {
  "derive-blocks": DeriveBlocksPayload,
  "purge-trash": PurgeTrashPayload,
  "file-thumbnail": FileThumbnailPayload,
  "file-gc": FileGcPayload,
  "derive-row-search": DeriveRowSearchV1,
  "derive-embeds": DeriveEmbedsV1,
  "sweep-orphan-inline": SweepOrphanInlineV1,
  "send-invite-email": SendInviteEmailV1,
  "notify-activity": NotifyActivityV1,
  "notify-mentions": NotifyMentionsV1,
  "notify-assigned": NotifyAssignedV1,
  "notify-push": NotifyPushV1,
  "notify-email": NotifyEmailV1,
  "daily-digest-tick": DailyDigestTickV1,
  "daily-digest": DailyDigestV1,
  "comments-purge-orphans": CommentsPurgeOrphansV1,
  "notifications-purge-orphans": NotificationsPurgeOrphansV1,
  "purge-workspaces": PurgeWorkspacesV1,
  "comments-blocks-moved": CommentsBlocksMovedV1,
  "relation-sync": RelationSyncV1,
  "relation-pair": RelationPairV1,
} as const;

export type JobName = keyof typeof JOB_PAYLOADS;
export type JobPayload<N extends JobName = JobName> = z.infer<(typeof JOB_PAYLOADS)[N]>;

export const JOB_NAMES: readonly JobName[] = [
  "derive-blocks",
  "purge-trash",
  "file-thumbnail",
  "file-gc",
  "derive-row-search",
  "derive-embeds",
  "sweep-orphan-inline",
  "send-invite-email",
  "notify-activity",
  "notify-mentions",
  "notify-assigned",
  "notify-push",
  "notify-email",
  "daily-digest-tick",
  "daily-digest",
  "comments-purge-orphans",
  "notifications-purge-orphans",
  "purge-workspaces",
  "comments-blocks-moved",
  "relation-sync",
  "relation-pair",
];

export function isJobName(name: string): name is JobName {
  return Object.hasOwn(JOB_PAYLOADS, name);
}

/** Validates a job payload by queue name; throws on an unknown name or a payload that does not parse. */
export function parseJobPayload<N extends JobName>(name: N, raw: unknown): JobPayload<N>;
export function parseJobPayload(name: string, raw: unknown): JobPayload;
export function parseJobPayload(name: string, raw: unknown): JobPayload {
  if (!isJobName(name)) throw new TypeError(`Unknown job name "${name}"`);
  return JOB_PAYLOADS[name].parse(raw);
}
