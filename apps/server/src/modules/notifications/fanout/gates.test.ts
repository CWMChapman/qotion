import {
  DEFAULT_NOTIFICATION_PREFS,
  PageId,
  type NotificationPrefs,
  type UserId,
  type WorkspaceId,
} from "@tn/core/contracts";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { userCtx } from "../../workspaces/test-helpers.ts";
import { notificationPrefs, notifications } from "../tables.ts";
import { createFanoutHarness, seedFanoutWorld, type FanoutHarness, type FanoutWorld } from "./test-helpers.ts";
import { shouldSendEmail, shouldSendPush } from "./gates.ts";

const db = getTestDb();

let world: FanoutWorld;
let h: FanoutHarness;

beforeEach(async () => {
  world = await seedFanoutWorld(db);
  h = createFanoutHarness(db);
});

afterAll(async () => {
  await closeTestDb();
});

async function setPrefs(workspaceId: WorkspaceId, userId: UserId, config: NotificationPrefs): Promise<void> {
  await db.orm.insert(notificationPrefs).values({ workspaceId, userId, config, version: 1 });
}

async function ownerRows(): Promise<number> {
  const rows = await db.orm
    .select({ id: notifications.id })
    .from(notifications)
    .where(eq(notifications.userId, world.owner));
  return rows.length;
}

/** Owner watches a row; member changes its status. Drains the resulting notify-activity job. */
async function statusChangeByMember(): Promise<void> {
  const { row } = await h.rows.create(world.ctx(world.owner), {
    collectionId: world.collectionId,
    props: { [world.titleId]: [{ text: "Gate" }], [world.statusId]: world.optTodo },
  });
  await h.rows.patch(userCtx({ workspaceId: world.workspaceId, userId: world.member, clientMutationId: "g-patch" }), {
    rowId: PageId.parse(row.id),
    props: { [world.statusId]: world.optDone },
  });
  await h.drainNotifyActivity();
}

function jobNames(): string[] {
  return h.enqueued.map((j) => j.name);
}

/**
 * Names of notify-push / notify-email jobs whose notification belongs to the owner. Jobs carry only
 * a notificationId, and the member's rows from this same fan-out must not count against the owner.
 */
async function ownerDeliveryJobNames(): Promise<string[]> {
  const rows = await db.orm
    .select({ id: notifications.id })
    .from(notifications)
    .where(eq(notifications.userId, world.owner));
  const mine = new Set<string>(rows.map((r) => r.id));
  return h.enqueued
    .filter((j) => j.name === "notify-push" || j.name === "notify-email")
    .filter((j) => mine.has(String((j.payload as { notificationId?: unknown }).notificationId)))
    .map((j) => j.name);
}

describe("fanout gates", () => {
  it("pure gate rules: muted suppresses push and email; mentions level only passes mention type", () => {
    const base = DEFAULT_NOTIFICATION_PREFS;
    expect(shouldSendPush({ ...base, muted: true, push: "all" }, "status_change")).toBe(false);
    expect(shouldSendEmail({ ...base, muted: true, email: "all" }, "comment")).toBe(false);
    expect(shouldSendPush({ ...base, push: "mentions" }, "comment")).toBe(false);
    expect(shouldSendPush({ ...base, push: "mentions" }, "mention")).toBe(true);
    expect(shouldSendEmail({ ...base, email: "mentions" }, "person_assigned")).toBe(true);
    expect(shouldSendEmail({ ...base, email: "all" }, "comment")).toBe(true);
  });

  it("muted owner: row is created but no notify-push or notify-email job is enqueued", async () => {
    await setPrefs(world.workspaceId, world.owner, { ...DEFAULT_NOTIFICATION_PREFS, muted: true, push: "all", email: "all" });
    await statusChangeByMember();
    expect(await ownerRows()).toBe(1);
    expect(await ownerDeliveryJobNames()).toEqual([]);
  });

  it("push 'mentions' level: a status_change row gets no notify-push job", async () => {
    await setPrefs(world.workspaceId, world.owner, { ...DEFAULT_NOTIFICATION_PREFS, push: "mentions" });
    await statusChangeByMember();
    expect(await ownerRows()).toBe(1);
    expect(await ownerDeliveryJobNames()).not.toContain("notify-push");
  });

  it("control: push 'all' enqueues notify-push for the created row", async () => {
    await setPrefs(world.workspaceId, world.owner, { ...DEFAULT_NOTIFICATION_PREFS, push: "all" });
    await statusChangeByMember();
    expect(await ownerDeliveryJobNames()).toContain("notify-push");
  });

  it("source write rolls back when the in-tx enqueue fails: no notify job, no row, status unchanged", async () => {
    const { row } = await h.rows.create(world.ctx(world.owner), {
      collectionId: world.collectionId,
      props: { [world.titleId]: [{ text: "Rollback" }], [world.statusId]: world.optTodo },
    });
    h.enqueued.length = 0;
    h.failNextEnqueue.on = true;
    await expect(
      h.rows.patch(userCtx({ workspaceId: world.workspaceId, userId: world.member, clientMutationId: "g-fail" }), {
        rowId: PageId.parse(row.id),
        props: { [world.statusId]: world.optDone },
      }),
    ).rejects.toThrow("boom");
    expect(jobNames().filter((n) => n.startsWith("notify-"))).toEqual([]);
    const listed = await h.rows.list(world.ctx(world.owner), { collectionId: world.collectionId, limit: 10, ids: [PageId.parse(row.id)] });
    expect(listed.rows[0]?.props[world.statusId]).toBe(world.optTodo);
    expect(await ownerRows()).toBe(0);
  });
});
