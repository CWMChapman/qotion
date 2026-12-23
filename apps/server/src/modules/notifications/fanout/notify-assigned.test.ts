import { PageId, PropertyId, type NotifyAssignedV1 } from "@tn/core/contracts";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { newId } from "../../../ids.ts";
import { seedWorkspace } from "../../workspaces/test-helpers.ts";
import { renderNotifications } from "../inbox/render.ts";
import { toNotificationRow } from "../delivery/row.ts";
import { notificationPrefs, notifications } from "../tables.ts";
import { handleNotifyAssigned } from "./notify-assigned.ts";
import { createFanoutHarness, seedFanoutWorld, type FanoutHarness, type FanoutWorld } from "./test-helpers.ts";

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

const stored = () => db.orm.select().from(notifications).where(eq(notifications.workspaceId, world.workspaceId));

async function job(userIds: NotifyAssignedV1["userIds"]): Promise<NotifyAssignedV1> {
  const { row } = await h.rows.create(world.ctx(world.owner), { collectionId: world.collectionId, props: { [world.titleId]: [{ text: "Ship it" }] } });
  return { v: 1, workspaceId: world.workspaceId, rowId: PageId.parse(row.id), propertyId: PropertyId.parse(newId()), userIds, actorId: world.owner, mutationKey: "m-1" };
}

describe("notify-assigned", () => {
  it("tells readers only, never the actor, once per write, and renders the entry", async () => {
    const outsider = (await seedWorkspace(db)).userId;
    const payload = await job([world.owner, world.member, outsider]);
    h.enqueued.length = 0;
    await handleNotifyAssigned(h.deps, payload);
    await handleNotifyAssigned(h.deps, payload);
    const rows = await stored();
    expect(rows.map((r) => [r.userId, r.type])).toEqual([[world.member, "person_assigned"]]);
    expect(h.enqueued.map((j) => j.name)).toContain("notify-email");
    const rendered = await renderNotifications(db, h.deps.inboxRender, { workspaceId: world.workspaceId, userId: world.member, rows: rows.map(toNotificationRow) });
    expect([...rendered.values()]).toMatchObject([{ type: "person_assigned", page: { title: "Ship it" }, actor: { id: world.owner }, assignment: { propertyName: "Person" } }]);
  });

  it("queues no email or push for a muted recipient", async () => {
    await db.orm.insert(notificationPrefs).values({
      workspaceId: world.workspaceId,
      userId: world.member,
      config: { v: 1, muted: true, push: "all", email: "all", digest: false, zone: "UTC" },
    });
    const payload = await job([world.member]);
    h.enqueued.length = 0;
    await handleNotifyAssigned(h.deps, payload);
    expect(await stored()).toHaveLength(1);
    expect(h.enqueued).toEqual([]);
  });
});
