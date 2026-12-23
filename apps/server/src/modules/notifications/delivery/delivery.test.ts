import {
  CommentId,
  MentionId,
  NotificationId,
  PageId,
  PushSubscriptionId,
  TeamId,
  ThreadId,
  UserId,
  type NotificationPayload,
  WorkspaceId,
} from "@tn/core/contracts";
import { keyBetween } from "@tn/core/domain";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { runInTx } from "../../../db/tx.ts";
import { newId } from "../../../ids.ts";
import type { JobPayload, Jobs, JobSpec } from "../../../infra/jobs/port.ts";
import { createMemoryMailer } from "../../../infra/mail/memory.ts";
import { createMemoryPush } from "../../../infra/push/memory.ts";
import type { Push, PushResult } from "../../../infra/push/port.ts";
import { createPagesPort } from "../../content/index.ts";
import { pages } from "../../content/tables.ts";
import { getUsersByIds } from "../../identity/index.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { user as userTable } from "../../identity/tables.ts";
import { createWorkspaceAccess, getWorkspaceRow } from "../../workspaces/index.ts";
import { workspaceMembers } from "../../workspaces/tables.ts";
import { seedMember, seedWorkspace } from "../../workspaces/test-helpers.ts";
import { createRecipientAccess } from "../access/service.ts";
import { insertMany } from "../inbox/repo.ts";
import { upsertSubscription } from "../push-subscriptions/repo.ts";
import { digestRuns, notificationPrefs, notifications, pushSubscriptions } from "../tables.ts";
import { registerDeliveryJobs, type DeliveryDeps } from "./public.ts";

const APP_URL = "http://localhost:4473/";
const VALID_ENDPOINT = "https://fcm.googleapis.com/fcm/send/token-1";
const db = getTestDb();
const pagesPort = createPagesPort(db);
const access = createWorkspaceAccess({ orm: db.orm });
const recipientAccess = createRecipientAccess({ pages: pagesPort, workspaces: access });

interface EnqueuedJob {
  name: string;
  payload: JobPayload;
  opts?: { singletonKey?: string; startAfter?: Date };
}

function createTestJobs() {
  const specs = new Map<string, JobSpec<JobPayload>>();
  const scheduled: Array<{ name: string; cron: string; payload: JobPayload }> = [];
  const enqueued: EnqueuedJob[] = [];

  const jobs: Jobs = {
    async enqueue(...[, name, payload, opts]: Parameters<Jobs["enqueue"]>) {
      enqueued.push({ name, payload, ...(opts === undefined ? {} : { opts }) });
    },
    async register<P extends JobPayload>(spec: JobSpec<P>) {
      specs.set(spec.name, spec as unknown as JobSpec<JobPayload>);
    },
    async schedule(name, cron, payload) {
      scheduled.push({ name, cron, payload });
    },
    async start() {},
    async stop() {},
  };

  async function run(name: string, raw: unknown): Promise<void> {
    const spec = specs.get(name);
    if (spec === undefined) throw new Error(`Job ${name} not registered`);
    const parsed = spec.schema.parse(raw);
    await spec.handler(parsed, { jobId: newId() });
  }

  return { jobs, scheduled, enqueued, run };
}

let currentNow = new Date("2026-12-09T02:35:00.000Z"); // 08:05 Asia/Kolkata, 21:35 prev day America/New_York
const deletedComments = new Set<CommentId>();
const invalidSessions = new Set<string>();
let nextPushOverride: ((endpoint: string) => Promise<PushResult>) | null = null;

const memoryPush = createMemoryPush({ now: () => currentNow });
const memoryMailer = createMemoryMailer({ now: () => currentNow });

const pushPort: Push = {
  enabled: true,
  vapidPublicKey: null,
  async send(target, message) {
    if (nextPushOverride !== null) {
      return nextPushOverride(target.endpoint);
    }
    return memoryPush.send(target, message);
  },
};

function makeDeps(): DeliveryDeps {
  return {
    db,
    appUrl: APP_URL,
    push: pushPort,
    mailer: memoryMailer,
    auth: {
      isSessionValid: async (sid) => !invalidSessions.has(sid),
    },
    now: () => currentNow,
    recipientAccess,
    getWorkspaceRow: (d, wsId) => getWorkspaceRow(d, wsId),
    async listMemberIds(d, wsId) {
      const rows = await d.orm
        .select({ userId: workspaceMembers.userId })
        .from(workspaceMembers)
        .where(eq(workspaceMembers.workspaceId, wsId));
      return rows.map((r) => UserId.parse(r.userId));
    },
    getUsersByIds: (d, ids) => getUsersByIds({ orm: d.orm, pool: db.pool, close: db.close }, [...ids]),
    async getPagesMeta(d, { workspaceId, pageIds }) {
      if (pageIds.length === 0) return new Map();
      const rows = await d.orm
        .select({ id: pages.id, title: pages.title, collectionId: pages.collectionId })
        .from(pages)
        .where(and(eq(pages.workspaceId, workspaceId), inArray(pages.id, [...pageIds])));
      return new Map(rows.map((r) => [PageId.parse(r.id), { title: r.title, collectionId: r.collectionId }]));
    },
    async getCommentForNotification(_d, { commentId }) {
      if (deletedComments.has(commentId)) return null;
      return { excerpt: "Hello from comment" };
    },
    getBlockExcerpts: async () => new Map(),
    // Every team notice renders, so only the job's own checks can stop an email.
    getTeamForNotification: async () => ({
      name: "Design",
      canManage: true,
      memberSince: new Date(0),
      pendingRequests: [{ userId: ownerId, since: new Date(0) }],
    }),
    async getPropertySchemas() {
      return [];
    },
  };
}

let workspaceId: WorkspaceId;
let teamId: TeamId;
let ownerId: UserId;
let recipientId: UserId;
let pageId: PageId;
let harness: ReturnType<typeof createTestJobs>;

async function seedPage(title: string): Promise<PageId> {
  const id = PageId.parse(newId());
  await db.orm.insert(pages).values({
    id,
    workspaceId,
    teamId,
    title,
    parentType: "team",
    parentPageId: null,
    position: keyBetween(null, null),
    createdBy: ownerId,
    updatedBy: ownerId,
  });
  return id;
}

async function seedMentionNotification(opts: {
  userId?: UserId;
  actorId?: UserId | null;
  targetPageId?: PageId;
  commentId?: CommentId | null;
  createdAt?: Date;
}): Promise<NotificationId> {
  const id = NotificationId.parse(newId());
  const mentionId = MentionId.parse(newId());
  const payload: NotificationPayload = {
    v: 1,
    type: "mention",
    pageId: opts.targetPageId ?? pageId,
    blockId: null,
    commentId: opts.commentId === undefined ? CommentId.parse(newId()) : opts.commentId,
    threadId: ThreadId.parse(newId()),
    mentionId,
    actorId: opts.actorId === undefined ? ownerId : opts.actorId,
  };
  await runInTx(db.pool, (tx) =>
    insertMany(tx, [
      {
        id,
        workspaceId,
        userId: opts.userId ?? recipientId,
        pageId: opts.targetPageId ?? pageId,
        type: "mention",
        payload,
        dedupeKey: `mention:${mentionId}`,
        createdAt: opts.createdAt ?? currentNow,
      },
    ]),
  );
  return id;
}

async function seedPushSub(userId: UserId, endpoint = VALID_ENDPOINT, sessionId = "sess-1"): Promise<PushSubscriptionId> {
  return runInTx(db.pool, (tx) =>
    upsertSubscription(tx.orm, {
      id: PushSubscriptionId.parse(newId()),
      userId,
      sessionId,
      endpoint,
      p256dh: "B".repeat(87),
      auth: "a".repeat(22),
      label: "Browser",
      now: currentNow,
    }),
  );
}

beforeAll(async () => {
  harness = createTestJobs();
  await registerDeliveryJobs(harness.jobs, makeDeps());
});

beforeEach(async () => {
  currentNow = new Date("2026-12-09T02:35:00.000Z");
  deletedComments.clear();
  invalidSessions.clear();
  nextPushOverride = null;
  memoryPush.sent.length = 0;
  harness.enqueued.length = 0;
  // Each test gets its own workspace, owner, recipient and page, so it never clears or counts
  // another test's (or another file's) rows. memoryMailer is per-file, so tests track sent-count offsets.
  const ws = await seedWorkspace(db, { name: "Acme" });
  workspaceId = ws.workspaceId;
  teamId = ws.teamId;
  ownerId = ws.userId;
  const recipient = await seedUser(db, {
    email: `rec-${newId().slice(-8)}@example.test`,
    name: "Ada",
    emailVerified: true,
  });
  recipientId = recipient.id;
  await seedMember(db, { workspaceId, userId: recipientId, role: "member" });
  pageId = await seedPage("Project Spec");
});

/** Push subscriptions of one test's recipient (the table is shared across test files). */
async function subsOf(userId: UserId) {
  return db.orm.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
}

/** Notifications created in one test's workspace. */
async function notificationsOf(wsId: WorkspaceId) {
  return db.orm.select().from(notifications).where(eq(notifications.workspaceId, wsId));
}

afterAll(async () => {
  await closeTestDb();
});

describe("notifications delivery", () => {
  it("skips push and email when access is revoked or comment is deleted after fan-out", async () => {
    await seedPushSub(recipientId);
    const mailBefore = memoryMailer.sent().length;

    // Member removed between create and send
    const n1 = await seedMentionNotification({});
    await db.orm
      .delete(workspaceMembers)
      .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, recipientId)));

    await harness.run("notify-push", { v: 1, notificationId: n1 });
    await harness.run("notify-email", { v: 1, notificationId: n1 });
    expect(memoryPush.sent).toHaveLength(0);
    expect(memoryMailer.sent()).toHaveLength(mailBefore);

    // Re-add member, but delete the source comment
    await seedMember(db, { workspaceId, userId: recipientId, role: "member" });
    const commentId = CommentId.parse(newId());
    const n2 = await seedMentionNotification({ commentId });
    deletedComments.add(commentId);

    await harness.run("notify-push", { v: 1, notificationId: n2 });
    await harness.run("notify-email", { v: 1, notificationId: n2 });
    expect(memoryPush.sent).toHaveLength(0);
    expect(memoryMailer.sent()).toHaveLength(mailBefore);
  });

  it("deletes push subscription on 410, non-allowlisted endpoint, invalid session, and 5 consecutive 500s", async () => {
    // 410 Gone
    await seedPushSub(recipientId, VALID_ENDPOINT, "sess-410");
    const n1 = await seedMentionNotification({});
    nextPushOverride = async () => ({ ok: false, gone: true, status: 410 });
    await harness.run("notify-push", { v: 1, notificationId: n1 });
    expect(await subsOf(recipientId)).toHaveLength(0);

    // Non-allowlisted endpoint stored directly
    await db.orm.insert(pushSubscriptions).values({
      id: newId(),
      userId: recipientId,
      sessionId: "sess-bad",
      endpoint: "https://evil.example.com/push",
      p256dh: "B".repeat(87),
      auth: "a".repeat(22),
      createdAt: currentNow,
    });
    nextPushOverride = null;
    await harness.run("notify-push", { v: 1, notificationId: n1 });
    expect(memoryPush.sent).toHaveLength(0);
    expect(await subsOf(recipientId)).toHaveLength(0);

    // Invalid session
    await seedPushSub(recipientId, VALID_ENDPOINT, "sess-revoked");
    invalidSessions.add("sess-revoked");
    await harness.run("notify-push", { v: 1, notificationId: n1 });
    expect(memoryPush.sent).toHaveLength(0);
    expect(await subsOf(recipientId)).toHaveLength(0);
    invalidSessions.clear();

    // 5 consecutive 500s
    await seedPushSub(recipientId, VALID_ENDPOINT, "sess-500");
    nextPushOverride = async () => ({ ok: false, gone: false, status: 500 });
    for (let i = 0; i < 4; i++) {
      await harness.run("notify-push", { v: 1, notificationId: n1 });
      const rows = await subsOf(recipientId);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.failureCount).toBe(i + 1);
    }
    await harness.run("notify-push", { v: 1, notificationId: n1 });
    expect(await subsOf(recipientId)).toHaveLength(0);
  });

  it("sanitizes email subject, escapes HTML, uses APP_URL, sets tag, and requires emailVerified", async () => {
    const mailBefore = memoryMailer.sent().length;
    const xssPage = await seedPage("Spec\r\nBcc: evil@attacker.test <script>alert(1)</script>");
    const n1 = await seedMentionNotification({ targetPageId: xssPage });

    await harness.run("notify-email", { v: 1, notificationId: n1 });
    const sent = memoryMailer.sent().slice(mailBefore);
    expect(sent).toHaveLength(1);
    const mail = sent[0]!;
    expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(mail.subject).toContain("Bcc:");
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).toContain("&lt;script&gt;");
    expect(mail.html).toContain(`href="${APP_URL}n/${n1}?u=${recipientId}"`);
    expect(mail.tag).toBe("mention");

    // Unverified email -> no mail
    await db.orm
      .update(userTable)
      .set({ emailVerified: false })
      .where(eq(userTable.id, recipientId));
    const n2 = await seedMentionNotification({ targetPageId: xssPage });
    await harness.run("notify-email", { v: 1, notificationId: n2 });
    expect(memoryMailer.sent().slice(mailBefore)).toHaveLength(1);
  });

  it("emails a join request and no other team notice, however the job was enqueued", async () => {
    const mailBefore = memoryMailer.sent().length;
    const seed = async (payload: NotificationPayload): Promise<NotificationId> => {
      const id = NotificationId.parse(newId());
      const row = { id, workspaceId, userId: recipientId, pageId: null, teamId, type: payload.type };
      await runInTx(db.pool, (tx) => insertMany(tx, [{ ...row, payload, dedupeKey: `${payload.type}:${id}`, createdAt: currentNow }]));
      return id;
    };
    const base = { v: 1 as const, teamId, actorId: ownerId };
    for (const payload of [
      { ...base, type: "team_join_approved" as const },
      { ...base, type: "team_added" as const },
      { ...base, type: "role_changed" as const, role: "owner" as const },
    ]) {
      await harness.run("notify-email", { v: 1, notificationId: await seed(payload) });
    }
    expect(memoryMailer.sent().slice(mailBefore)).toEqual([]);

    await harness.run("notify-email", { v: 1, notificationId: await seed({ ...base, type: "team_join_request" }) });
    expect(memoryMailer.sent().slice(mailBefore).map((m) => m.subject)).toEqual([expect.stringContaining("asked to join Design")]);
  });

  it("digest tick respects time zones, isolates bad zones, sends once per day, and skips empty/revoked", async () => {
    const nyUser = await seedUser(db, { email: `ny-${newId().slice(-8)}@example.test`, name: "NY" });
    const badZoneUser = await seedUser(db, { email: `bad-${newId().slice(-8)}@example.test`, name: "Bad" });
    await seedMember(db, { workspaceId, userId: nyUser.id, role: "member" });
    await seedMember(db, { workspaceId, userId: badZoneUser.id, role: "member" });

    // currentNow = 02:35 UTC -> 08:05 Asia/Kolkata, 21:35 America/New_York
    await db.orm.insert(notificationPrefs).values([
      { workspaceId, userId: recipientId, config: { v: 1, muted: false, push: "all", email: "mentions", digest: true, zone: "Asia/Kolkata" } },
      { workspaceId, userId: nyUser.id, config: { v: 1, muted: false, push: "all", email: "mentions", digest: true, zone: "America/New_York" } },
      { workspaceId, userId: badZoneUser.id, config: { v: 1, muted: false, push: "all", email: "mentions", digest: true, zone: "x" } as unknown as typeof notificationPrefs.$inferInsert.config },
    ]);

    expect(harness.scheduled).toEqual([
      { name: "daily-digest-tick", cron: "0 * * * *", payload: { v: 1 } },
    ]);

    await harness.run("daily-digest-tick", { v: 1 });
    // The tick scans prefs of every workspace, so keep only this test's digest jobs.
    const digests = harness.enqueued.filter(
      (j) => j.name === "daily-digest" && (j.payload as { workspaceId?: unknown }).workspaceId === workspaceId,
    );
    expect(digests).toHaveLength(1);
    expect(digests[0]?.payload).toEqual({
      v: 1,
      workspaceId,
      userId: recipientId,
      day: "2026-12-09",
    });
    const digestPayload = digests[0]?.payload;
    if (digestPayload === undefined) throw new Error("digest job missing");

    // Zero items -> no email (and claims digest_runs)
    const mailBefore = memoryMailer.sent().length;
    await harness.run("daily-digest", digestPayload);
    expect(memoryMailer.sent().slice(mailBefore)).toHaveLength(0);

    // Only a read item -> no email
    const readId = await seedMentionNotification({ targetPageId: await seedPage("Already read page") });
    await db.orm.update(notifications).set({ readAt: currentNow }).where(eq(notifications.id, readId));
    await db.orm.delete(digestRuns).where(eq(digestRuns.workspaceId, workspaceId));
    await harness.run("daily-digest", digestPayload);
    expect(memoryMailer.sent().slice(mailBefore)).toHaveLength(0);

    // Clear digest_runs, add an unread notification, run twice -> sends once, listing only unread items
    await db.orm.delete(digestRuns).where(eq(digestRuns.workspaceId, workspaceId));
    await seedMentionNotification({});
    await harness.run("daily-digest", digestPayload);
    await harness.run("daily-digest", digestPayload);
    expect(memoryMailer.sent().slice(mailBefore)).toHaveLength(1);
    expect(memoryMailer.sent().slice(mailBefore)[0]?.tag).toBe("digest");
    expect(memoryMailer.sent().slice(mailBefore)[0]?.text).not.toContain("Already read page");

    // Member removed before digest runs -> items absent -> no email
    await db.orm.delete(digestRuns).where(eq(digestRuns.workspaceId, workspaceId));
    await db.orm
      .delete(workspaceMembers)
      .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, recipientId)));
    await harness.run("daily-digest", digestPayload);
    expect(memoryMailer.sent().slice(mailBefore)).toHaveLength(1);

    // Missing/purged workspace -> no-ops before inserting digest_runs (no FK violation)
    await expect(
      harness.run("daily-digest", { v: 1, workspaceId: WorkspaceId.parse(newId()), userId: recipientId, day: "2026-04-12" }),
    ).resolves.toBeUndefined();
  });

  it("throttles to 20 per recipient and 10 per (actor, recipient) per rolling hour", async () => {
    await seedPushSub(recipientId);
    const mailBefore = memoryMailer.sent().length;

    // 5 different actors, 5 mentions each = 25 total -> 20 pushes, 20 emails, 25 inbox rows
    const actors: UserId[] = [];
    for (let a = 0; a < 5; a++) {
      const actor = await seedUser(db, { email: `actor-${a}-${newId().slice(-8)}@example.test`, name: `Actor ${a}` });
      await seedMember(db, { workspaceId, userId: actor.id, role: "member" });
      actors.push(actor.id);
    }

    const ids: NotificationId[] = [];
    for (const actorId of actors) {
      for (let i = 0; i < 5; i++) {
        ids.push(await seedMentionNotification({ actorId }));
      }
    }
    for (const id of ids) {
      await harness.run("notify-push", { v: 1, notificationId: id });
      await harness.run("notify-email", { v: 1, notificationId: id });
    }
    expect(memoryPush.sent).toHaveLength(20);
    expect(memoryMailer.sent().slice(mailBefore)).toHaveLength(20);
    expect(await notificationsOf(workspaceId)).toHaveLength(25);

    // Advance 2 hours; 15 mentions from 1 actor -> 10 pushes, 10 emails, 15 new inbox rows
    currentNow = new Date(currentNow.getTime() + 2 * 60 * 60 * 1000);
    memoryPush.sent.length = 0;
    const mailBefore2 = memoryMailer.sent().length;
    const singleActor = actors[0]!;
    const singleActorIds: NotificationId[] = [];
    for (let i = 0; i < 15; i++) {
      singleActorIds.push(await seedMentionNotification({ actorId: singleActor }));
    }
    for (const id of singleActorIds) {
      await harness.run("notify-push", { v: 1, notificationId: id });
      await harness.run("notify-email", { v: 1, notificationId: id });
    }
    expect(memoryPush.sent).toHaveLength(10);
    expect(memoryMailer.sent().slice(mailBefore2)).toHaveLength(10);
    expect(await notificationsOf(workspaceId)).toHaveLength(40);
  });
});
