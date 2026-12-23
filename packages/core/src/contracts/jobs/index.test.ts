import { describe, expect, it } from "vitest";
import notifyAssigned from "../__fixtures__/jobs/notify-assigned/v1.json" with { type: "json" };
import relationSync from "../__fixtures__/jobs/relation-sync/v1.json" with { type: "json" };
import relationPair from "../__fixtures__/jobs/relation-pair/v1.json" with { type: "json" };
import deriveEmbeds from "../__fixtures__/jobs/derive-embeds/v1.json" with { type: "json" };
import deriveRowSearch from "../__fixtures__/jobs/derive-row-search/v1.json" with { type: "json" };
import sweepOrphanInline from "../__fixtures__/jobs/sweep-orphan-inline/v1.json" with { type: "json" };
import deriveBlocks from "../__fixtures__/job-derive-blocks/v1.json" with { type: "json" };
import fileGc from "../__fixtures__/job-file-gc/v1.json" with { type: "json" };
import fileThumbnail from "../__fixtures__/job-file-thumbnail/v1.json" with { type: "json" };
import purgeTrash from "../__fixtures__/job-purge-trash/v1.json" with { type: "json" };
import commentsPurgeOrphans from "../__fixtures__/jobs/comments-purge-orphans/v1.json" with { type: "json" };
import commentsBlocksMoved from "../__fixtures__/jobs/comments-blocks-moved/v1.json" with { type: "json" };
import dailyDigest from "../__fixtures__/jobs/daily-digest/v1.json" with { type: "json" };
import dailyDigestTick from "../__fixtures__/jobs/daily-digest-tick/v1.json" with { type: "json" };
import notificationsPurgeOrphans from "../__fixtures__/jobs/notifications-purge-orphans/v1.json" with { type: "json" };
import purgeWorkspaces from "../__fixtures__/jobs/purge-workspaces/v1.json" with { type: "json" };
import notifyActivity from "../__fixtures__/jobs/notify-activity/v1.json" with { type: "json" };
import notifyEmail from "../__fixtures__/jobs/notify-email/v1.json" with { type: "json" };
import notifyMentions from "../__fixtures__/jobs/notify-mentions/v1.json" with { type: "json" };
import notifyPush from "../__fixtures__/jobs/notify-push/v1.json" with { type: "json" };
import sendInviteEmail from "../__fixtures__/send-invite-email/v1.json" with { type: "json" };
import { JOB_NAMES, JOB_PAYLOADS, isJobName, parseJobPayload, type JobName } from "./index.ts";

const FIXTURES: Record<JobName, unknown[]> = {
  "notify-assigned": [notifyAssigned],
  "comments-blocks-moved": [commentsBlocksMoved],
  "derive-blocks": deriveBlocks,
  "purge-trash": purgeTrash,
  "file-thumbnail": fileThumbnail,
  "file-gc": fileGc,
  "derive-row-search": deriveRowSearch,
  "derive-embeds": deriveEmbeds,
  "sweep-orphan-inline": sweepOrphanInline,
  "send-invite-email": sendInviteEmail,
  "notify-activity": notifyActivity,
  "notify-mentions": notifyMentions,
  "notify-push": notifyPush,
  "notify-email": notifyEmail,
  "daily-digest-tick": dailyDigestTick,
  "daily-digest": dailyDigest,
  "comments-purge-orphans": commentsPurgeOrphans,
  "notifications-purge-orphans": notificationsPurgeOrphans,
  "purge-workspaces": purgeWorkspaces,
  "relation-sync": [relationSync],
  "relation-pair": [relationPair],
};

describe("parseJobPayload", () => {
  it("registry and JOB_NAMES agree", () => {
    expect([...JOB_NAMES].sort()).toEqual(Object.keys(JOB_PAYLOADS).sort());
  });

  it.each(JOB_NAMES)("accepts every %s fixture", (name) => {
    for (const raw of FIXTURES[name]) expect(parseJobPayload(name, raw)).toEqual(raw);
  });

  it.each(JOB_NAMES)("%s rejects a payload without v", (name) => {
    expect(() => parseJobPayload(name, {})).toThrow();
    expect(() => parseJobPayload(name, { v: 2 })).toThrow();
  });

  it.each(["unknown-job", "", "constructor", "toString", "__proto__"])("rejects unknown name %j", (name) => {
    expect(() => parseJobPayload(name, { v: 1 })).toThrow(TypeError);
    expect(isJobName(name)).toBe(false);
  });

  it("id-carrying jobs reject malformed ids", () => {
    expect(() => parseJobPayload("derive-blocks", { v: 1, workspaceId: "x", pageId: "y" })).toThrow();
  });
});
