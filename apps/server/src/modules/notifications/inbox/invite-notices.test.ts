import {
  InvitationId,
  NotifyActivityV1,
  UserId,
  Uuid,
  WorkspaceId,
  type NotificationId,
} from "@tn/core/contracts";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { activity } from "../../../db/tables.ts";
import { newId } from "../../../ids.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { getInvitationInviter, listMemberIds } from "../../workspaces/index.ts";
import { seedMember, seedWorkspace, userCtx } from "../../workspaces/test-helpers.ts";
import { invitations } from "../../workspaces/tables.ts";
import { createFanoutHarness, removeMember, type FanoutHarness } from "../fanout/test-helpers.ts";
import { handleNotifyActivity } from "../fanout/notify-activity.ts";
import { renderNotifications } from "./render.ts";
import { createInboxService } from "./service.ts";
import { notifications } from "../tables.ts";
import type { NotificationRow } from "./repo.ts";

const db = getTestDb();

let h: FanoutHarness;
let workspaceId: WorkspaceId;
let inviter: UserId;
let invitee: UserId;
let invitationId: InvitationId;

beforeAll(async () => {
  h = createFanoutHarness(db);
  const ws = await seedWorkspace(db);
  workspaceId = ws.workspaceId;
  inviter = ws.userId;
  invitee = (await seedUser(db, { email: `invitee-${newId()}@example.test`, name: "Ada Lovelace" })).id;
  await seedMember(db, { workspaceId });
  invitationId = InvitationId.parse(newId());
  await db.orm.insert(invitations).values({
    id: invitationId,
    workspaceId,
    email: `invitee-${newId()}@example.test`,
    role: "member",
    mode: "any",
    nonce: newId(),
    tokenHash: newId().replaceAll("-", ""),
    invitedBy: inviter,
    createdAt: FIXED_NOW,
    expiresAt: new Date(FIXED_NOW.getTime() + 7 * 24 * 60 * 60 * 1000),
  });
});

afterAll(async () => {
  await closeTestDb();
});

const deps = () => ({ ...h.deps, getInvitationInviter });

async function insertActivity(verb: "invitation.accepted" | "invitation.declined", seq: number): Promise<string> {
  const id = newId();
  await db.orm.insert(activity).values({
    id,
    seq,
    workspaceId,
    actorId: invitee,
    actorKind: "user",
    clientMutationId: newId(),
    verb,
    targetType: "invitation",
    targetId: invitationId,
    diff:
      verb === "invitation.accepted"
        ? { v: 1, invitationId, userId: invitee, role: "member" }
        : { v: 1, invitationId, userId: invitee },
    requestId: newId(),
    at: FIXED_NOW,
  });
  return id;
}

async function runNotice(verb: "invitation.accepted" | "invitation.declined", seq: number): Promise<NotificationRow[]> {
  const activityId = await insertActivity(verb, seq);
  h.enqueued.length = 0;
  await handleNotifyActivity(deps(), NotifyActivityV1.parse({ v: 1, workspaceId, activityId: Uuid.parse(activityId) }));
  const rows = await db.orm
    .select()
    .from(notifications)
    .where(and(eq(notifications.workspaceId, workspaceId), eq(notifications.userId, inviter)));
  return rows
    .filter((row) => row.dedupeKey === `invite:${activityId}`)
    .map((row) => ({
      id: row.id as NotificationId,
      workspaceId,
      userId: inviter,
      pageId: null,
      teamId: row.teamId === null ? null : (row.teamId as NotificationRow["teamId"]),
      type: row.type,
      payload: row.payload,
      dedupeKey: row.dedupeKey,
      createdAt: row.createdAt,
      readAt: row.readAt,
    }));
}

function inbox() {
  return createInboxService({
    ...h.deps.inboxRender,
    pool: db.pool,
    orm: db.orm,
    bus: { publish: () => undefined },
  });
}

describe("invite notices", () => {
  it("accept notifies the inviter with push, no email, and an invite item only when opted in", async () => {
    const rows = await runNotice("invitation.accepted", 1);
    expect(rows).toHaveLength(1);
    const row = rows[0];
    if (row === undefined) throw new Error("accept notice missing");
    expect(row).toMatchObject({ type: "invite_accepted", pageId: null, teamId: null });
    expect(row?.payload).toMatchObject({ v: 1, type: "invite_accepted", invitationId, actorId: invitee });
    expect(h.enqueued.map((job) => job.name)).toEqual(["notify-push"]);

    const hidden = await renderNotifications({ orm: db.orm }, h.deps.inboxRender, {
      workspaceId,
      userId: inviter,
      rows: rows as NotificationRow[],
    });
    expect(hidden.size).toBe(0);

    const shown = await renderNotifications({ orm: db.orm }, h.deps.inboxRender, {
      workspaceId,
      userId: inviter,
      rows: rows as NotificationRow[],
      withInvites: true,
    });
    const item = shown.get(row.id);
    expect(item).toMatchObject({ type: "invite_accepted", page: null, team: null, actor: null });
    expect(item?.invite).toEqual({ name: "Ada Lovelace", email: expect.stringContaining("@example.test") });

    const svc = inbox();
    const ctx = userCtx({ userId: inviter, workspaceId, clientMutationId: newId() });
    await expect(
      svc.getById(ctx, { workspaceId, notificationId: row.id, inviteNotices: false }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      svc.getById(ctx, { workspaceId, notificationId: row.id, inviteNotices: true }),
    ).resolves.toMatchObject({ type: "invite_accepted" });
  });

  it("decline notifies the inviter the same way", async () => {
    const rows = await runNotice("invitation.declined", 2);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.payload).toMatchObject({ v: 1, type: "invite_declined", invitationId, actorId: invitee });
    expect(h.enqueued.map((job) => job.name)).toEqual(["notify-push"]);
  });

  it("hides the notice once the inviter leaves the workspace", async () => {
    const rows = await db.orm
      .select()
      .from(notifications)
      .where(and(eq(notifications.workspaceId, workspaceId), eq(notifications.userId, inviter)));
    const asRows = rows.map((row) => ({
      id: row.id as NotificationId,
      workspaceId,
      userId: inviter,
      pageId: null,
      teamId: row.teamId === null ? null : (row.teamId as NotificationRow["teamId"]),
      type: row.type,
      payload: row.payload,
      dedupeKey: row.dedupeKey,
      createdAt: row.createdAt,
      readAt: row.readAt,
    }));
    await removeMember(db, workspaceId, inviter);
    const shown = await renderNotifications({ orm: db.orm }, h.deps.inboxRender, {
      workspaceId,
      userId: inviter,
      rows: asRows as NotificationRow[],
      withInvites: true,
    });
    expect(shown.size).toBe(0);
    expect(await listMemberIds(db, workspaceId)).not.toContain(inviter);
  });
});
