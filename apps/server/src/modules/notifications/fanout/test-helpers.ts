import { randomUUID } from "node:crypto";
import { and, eq, gte, inArray } from "drizzle-orm";
import type * as Y from "yjs";
import {
  CollectionId,
  OptionId,
  PropertyId,
  UserId,
  NotifyActivityV1,
  NotifyMentionsV1,
  PageId,
  type TeamId,
  type WorkspaceId,
} from "@tn/core/contracts";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { seedCollection } from "../../../../test/harness/seed-database.ts";
import type { Db } from "../../../db/client.ts";
import type { ServiceCtx } from "../../../db/ctx.ts";
import { scoped } from "../../../db/scoped.ts";
import { runInTx } from "../../../db/tx.ts";
import type { WriteDeps } from "../../../db/withWrite.ts";
import { newId } from "../../../ids.ts";
import type { BusMessage } from "../../../infra/bus/port.ts";
import type { JobPayload } from "../../../infra/jobs/port.ts";
import {
  createCommentsService,
  createMentionHooks,
  getCommentForNotification,
  getMentionsForNotification,
  listPageParticipants,
  listThreadParticipants,
} from "../../comments/index.ts";
import { createPagesPort, createRowService, getPropertySchemas } from "../../content/index.ts";
import { pageEditors, pages } from "../../content/tables.ts";
import { getUsersByIds } from "../../identity/index.ts";
import { createWorkspaceAccess, getWorkspaceRow, listMemberIds } from "../../workspaces/index.ts";
import { seedMember, seedWorkspace, userCtx } from "../../workspaces/test-helpers.ts";
import { workspaceMembers } from "../../workspaces/tables.ts";
import { createRecipientAccess, type RecipientAccess } from "../access/service.ts";
import { createEffectiveWatchers } from "../watches/service.ts";
import { createAfterActivityHandler } from "./after-activity.ts";
import { createMentionsCreatedHandler } from "./mentions-created.ts";
import type { InboxRenderDeps } from "../inbox/public.ts";
import type { FanoutDeps } from "./deliver.ts";
import { handleNotifyActivity } from "./notify-activity.ts";
import { handleNotifyMentions } from "./notify-mentions.ts";

export interface EnqueuedJob {
  name: string;
  payload: JobPayload;
}

export interface FanoutWorld {
  workspaceId: WorkspaceId;
  teamId: TeamId;
  owner: UserId;
  member: UserId;
  collectionId: CollectionId;
  titleId: PropertyId;
  statusId: PropertyId;
  notesId: PropertyId;
  optTodo: OptionId;
  optDone: OptionId;
  ctx: (userId: UserId) => ServiceCtx;
}

export interface FanoutHarness {
  db: Db;
  deps: FanoutDeps;
  write: WriteDeps;
  rows: ReturnType<typeof createRowService>;
  jobs: { enqueue(tx: unknown, name: string, payload: JobPayload): Promise<void> };
  enqueued: EnqueuedJob[];
  published: BusMessage[];
  logs: Record<string, unknown>[];
  /** Runs and clears every queued `notify-activity` and `notify-mentions` job, in order. */
  drainNotifyActivity(): Promise<void>;
  /** Throws from the job enqueue on the next call (for rollback tests). */
  failNextEnqueue: { on: boolean };
}

/** In-memory job queue: records enqueues and can be told to fail the next one (rollback tests). */
function captureJobs(enqueued: EnqueuedJob[], failNextEnqueue: { on: boolean }) {
  return {
    async enqueue(_tx: unknown, name: string, payload: JobPayload) {
      if (failNextEnqueue.on) {
        failNextEnqueue.on = false;
        throw new Error("boom: enqueue failed inside the write tx");
      }
      enqueued.push({ name, payload });
    },
    async register() {},
    async schedule() {},
    async start() {},
    async stop() {},
  };
}

function buildEffectiveWatchers(recipientAccess: RecipientAccess) {
  return createEffectiveWatchers({
    async getPageCreator(d, { workspaceId, pageId }) {
      const [row] = await d.orm
        .select({ createdBy: pages.createdBy })
        .from(pages)
        .where(and(eq(pages.workspaceId, workspaceId), eq(pages.id, pageId)))
        .limit(1);
      return row === undefined ? null : UserId.parse(row.createdBy);
    },
    async recentEditors(d, { workspaceId, pageId, since }) {
      const rows = await d.orm
        .select({ userId: pageEditors.userId, lastAt: pageEditors.lastAt })
        .from(pageEditors)
        .where(
          and(eq(pageEditors.workspaceId, workspaceId), eq(pageEditors.pageId, pageId), gte(pageEditors.lastAt, since)),
        );
      return rows.map((r) => ({ userId: UserId.parse(r.userId), lastAt: r.lastAt }));
    },
    recipientAccess,
  });
}

/** The inbox's render deps, as the server composes them. */
function buildInboxRender(db: Db, recipientAccess: RecipientAccess): InboxRenderDeps {
  return {
    recipientAccess,
    getWorkspaceRow,
    listMemberIds,
    getUsersByIds: (d, ids) => getUsersByIds({ ...db, orm: d.orm }, [...ids]),
    async getPagesMeta(d, { workspaceId, pageIds }) {
      if (pageIds.length === 0) return new Map();
      const rows = await d.orm
        .select({ id: pages.id, title: pages.title, collectionId: pages.collectionId })
        .from(pages)
        .where(and(eq(pages.workspaceId, workspaceId), inArray(pages.id, [...pageIds])));
      return new Map(rows.map((r) => [PageId.parse(r.id), { title: r.title, collectionId: r.collectionId }]));
    },
    getCommentForNotification,
    getPropertySchemas,
    getBlockExcerpts: async () => new Map(),
  };
}

/** Fan-out deps over the real Postgres; jobs and bus are in-memory capture queues. */
export function createFanoutHarness(db: Db): FanoutHarness {
  const enqueued: EnqueuedJob[] = [];
  const published: BusMessage[] = [];
  const logs: Record<string, unknown>[] = [];
  const failNextEnqueue = { on: false };
  const jobs = captureJobs(enqueued, failNextEnqueue);
  const bus = {
    publish: (m: BusMessage) => {
      published.push(m);
    },
    subscribe: () => () => undefined,
    close: async () => undefined,
  };
  const access = createWorkspaceAccess({ orm: db.orm });
  const recipientAccess = createRecipientAccess({ pages: createPagesPort(db), workspaces: access });
  const deps: FanoutDeps = {
    db,
    jobs,
    bus,
    recipientAccess,
    effectiveWatchers: buildEffectiveWatchers(recipientAccess),
    getCommentForNotification,
    getMentionsForNotification,
    listThreadParticipants,
    listPageParticipants,
    getPropertySchemas,
    inboxRender: buildInboxRender(db, recipientAccess),
    newId,
    now: () => FIXED_NOW,
    log: { warn: (obj, msg) => logs.push({ ...obj, msg }) },
  };
  const write: WriteDeps = {
    pool: db.pool,
    jobs,
    bus,
    newId,
    afterActivity: [createAfterActivityHandler({ jobs })],
  };
  const rows = createRowService({ write, db, access, now: () => FIXED_NOW, newId });

  async function drainNotifyActivity(): Promise<void> {
    const queue = enqueued.splice(0, enqueued.length);
    for (const job of queue) {
      if (job.name === "notify-activity") {
        await handleNotifyActivity(deps, NotifyActivityV1.parse(job.payload));
      } else if (job.name === "notify-mentions") {
        await handleNotifyMentions(deps, NotifyMentionsV1.parse(job.payload));
      }
    }
  }

  return { db, deps, write, rows, jobs, enqueued, published, logs, drainNotifyActivity, failNextEnqueue };
}

/** A workspace with an owner and a member, and a status+text database that the owner can see. */
export async function seedFanoutWorld(db: Db): Promise<FanoutWorld> {
  const ws = await seedWorkspace(db);
  const workspaceId = ws.workspaceId;
  const owner = ws.userId;
  const member = (await seedMember(db, { workspaceId })).userId;
  const statusId = PropertyId.parse(randomUUID());
  const notesId = PropertyId.parse(randomUUID());
  const seeded = await runInTx(db.pool, async (tx) =>
    seedCollection(scoped(tx, workspaceId), {
      teamId: ws.teamId,
      createdBy: owner,
      properties: [
        { id: statusId, name: "Status", type: "status" },
        { id: notesId, name: "Notes", type: "text", config: {} },
      ],
    }),
  );
  const schemas = await getPropertySchemas(db, { workspaceId, collectionId: seeded.collection });
  const status = schemas.find((p) => p.id === statusId);
  const [optTodo, optDone] = [status?.options[0]?.id, status?.options[2]?.id];
  if (optTodo === undefined || optDone === undefined) throw new Error("status options not seeded");
  const ctx = (userId: UserId): ServiceCtx => userCtx({ workspaceId, userId, clientMutationId: `cmid-${newId()}` });
  return {
    workspaceId,
    teamId: ws.teamId,
    owner,
    member,
    collectionId: seeded.collection,
    titleId: seeded.titleId,
    statusId,
    notesId,
    optTodo,
    optDone,
    ctx,
  };
}

/** Removes a user's workspace membership (used to make a watcher a non-member). */
export async function removeMember(db: Db, workspaceId: WorkspaceId, userId: UserId): Promise<void> {
  await db.orm
    .delete(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)));
}

/** Comments service wired to the harness: its writes feed the same notify-activity and mention jobs. */
export function createCommentsForTest(db: Db, h: FanoutHarness, readDoc: () => Y.Doc | null = () => null) {
  const mentionHooks = createMentionHooks();
  mentionHooks.onMentionsCreated(createMentionsCreatedHandler({ jobs: h.jobs }));
  const service = createCommentsService({
    write: h.write,
    db,
    pages: createPagesPort(db),
    docs: { readYDocFlushed: async () => readDoc() },
    workspaces: createWorkspaceAccess({ orm: db.orm }),
    getUsersByIds: async () => [],
    mentionHooks,
    now: () => FIXED_NOW,
    newId,
  });
  return { service, mentionHooks };
}
