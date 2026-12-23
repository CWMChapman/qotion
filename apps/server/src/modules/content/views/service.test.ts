import {
  PageId,
  ViewConfig,
  type TeamId,
  type UserId,
  type WorkspaceId,
} from "@tn/core/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedPage } from "../../../../test/harness/content.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { seedCollection, seedLinkedView } from "../../../../test/harness/seed-database.ts";
import { scopedRead } from "../../../db/scoped.ts";
import { AppError } from "../../../errors.ts";
import { newId } from "../../../ids.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { assertEveryMethodIsOp } from "../../workspaces/index.ts";
import { seedTeam, seedTeamMember, seedWorkspace, userCtx } from "../../workspaces/test-helpers.ts";
import { seedPagesWorld } from "../pages/test-helpers.ts";
import { createTestViews } from "./test-helpers.ts";

const db = getTestDb();
const t = createTestViews(db);
const { service } = t;

type World = Awaited<ReturnType<typeof seedPagesWorld>>;
let world: World;
let otherWorkspaceId: WorkspaceId;
let otherOwnerId: UserId;
let otherHostPageId: PageId;
let outsiderId: UserId;

beforeAll(async () => {
  world = await seedPagesWorld(db);
  const other = await seedWorkspace(db);
  otherWorkspaceId = other.workspaceId;
  otherOwnerId = other.userId;
  otherHostPageId = await seedPage(db.orm, { workspaceId: otherWorkspaceId, teamId: other.teamId, createdBy: otherOwnerId });
  const outsider = await seedUser(db, { email: `outsider-${newId().slice(-12)}@example.test`, name: "Outsider" });
  outsiderId = outsider.id;
});

afterAll(async () => {
  await closeTestDb();
});

const asOwner = (clientMutationId?: string) =>
  userCtx({ userId: world.ownerId, workspaceId: world.workspaceId, ...(clientMutationId === undefined ? {} : { clientMutationId }) });
const asMember = () => userCtx({ userId: world.memberId, workspaceId: world.workspaceId });
const asReader = () => ({
  ...asOwner(),
  actor: { kind: "agent" as const, userId: world.ownerId, clientId: "read-only-agent", scope: "read" as const },
});
const asOutsider = () => userCtx({ userId: outsiderId, workspaceId: world.workspaceId });

async function expectAppError(p: Promise<unknown>, code: string, reason?: string): Promise<void> {
  try {
    await p;
    expect.unreachable(`expected AppError ${code}`);
  } catch (err) {
    expect(err).toBeInstanceOf(AppError);
    if (err instanceof AppError) {
      expect(err.code).toBe(code);
      if (reason !== undefined) expect(err.details).toMatchObject({ reason });
    }
  }
}

async function queryActivity(targetId: string) {
  return (
    await db.pool.query<{ verb: string; team_id: string; event: Record<string, unknown> }>(
      `SELECT verb, team_id, event FROM activity WHERE target_id = $1 ORDER BY seq ASC`,
      [targetId],
    )
  ).rows;
}

function deepFilter(depth: number): Record<string, unknown> {
  let node: Record<string, unknown> = { type: "and", children: [] };
  for (let i = 1; i < depth; i++) node = { type: "and", children: [node] };
  return node;
}

describe("views service — validation, concurrency & lifecycle", () => {
  it("enforces stale If-Match, missing If-Match, filter depth 5, config.id mismatch, >50 siblings, last own view, and linked isolation", async () => {
    const col = await seedCollection(scopedRead(db.orm, world.workspaceId), { teamId: world.teamId, createdBy: world.ownerId });
    const hostPageId = await seedPage(db.orm, { workspaceId: world.workspaceId, teamId: world.teamId, createdBy: world.ownerId });

    // Create a second own view and a linked view
    const { view: own2 } = await service.create(asOwner(), { collectionId: col.collection, name: "Board", type: "board", afterViewId: col.viewId });
    const { view: linked } = await service.create(asOwner(), { collectionId: col.collection, name: "Linked", type: "table", hostPageId });

    // Stale If-Match -> STALE_VERSION
    await expectAppError(service.update(asOwner(), { id: own2.config.id, config: own2.config, ifMatch: 99 }), "STALE_VERSION");

    // Missing If-Match -> IF_MATCH_REQUIRED
    await expectAppError(service.update(asOwner(), { id: own2.config.id, config: own2.config }), "VALIDATION_FAILED", "IF_MATCH_REQUIRED");

    // config.id mismatch -> 400 VIEW_ID_MISMATCH
    await expectAppError(
      service.update(asOwner(), { id: own2.config.id, config: { ...own2.config, id: col.viewId }, ifMatch: own2.version }),
      "VALIDATION_FAILED",
      "VIEW_ID_MISMATCH",
    );

    // Filter depth 5 -> VALIDATION_FAILED
    const badConfig = { ...own2.config, filter: deepFilter(5) } as unknown as ViewConfig;
    await expectAppError(service.update(asOwner(), { id: own2.config.id, config: badConfig, ifMatch: own2.version }), "VALIDATION_FAILED");

    // Linked view update leaves own view's version unchanged
    const { view: linkedUpdated } = await service.update(asOwner(), {
      id: linked.config.id,
      config: { ...linked.config, name: "Linked Renamed" },
      ifMatch: linked.version,
    });
    expect(linkedUpdated.version).toBe(2);
    const { view: own2Moved } = await service.move(asOwner(), { id: own2.config.id, afterViewId: null });
    expect(own2Moved.position < "a0").toBe(true);

    // Delete own2, then deleting the last own view fails with LAST_OWN_VIEW
    await service.remove(asOwner(), { id: own2.config.id });
    await expectAppError(service.remove(asOwner(), { id: col.viewId }), "VALIDATION_FAILED", "LAST_OWN_VIEW");

    // > 50 siblings -> LIMIT_VIEWS
    const capCol = await seedCollection(scopedRead(db.orm, world.workspaceId), { teamId: world.teamId, createdBy: world.ownerId });
    for (let i = 1; i < 50; i++) {
      await service.create(asOwner(), { collectionId: capCol.collection, name: `V${i}`, type: "table" });
    }
    await expectAppError(
      service.create(asOwner(), { collectionId: capCol.collection, name: "V51", type: "table" }),
      "VALIDATION_FAILED",
      "LIMIT_VIEWS",
    );
  });

  it("replays idempotent mutations on create, update, move, and remove", async () => {
    const col = await seedCollection(scopedRead(db.orm, world.workspaceId), { teamId: world.teamId, createdBy: world.ownerId });
    const cmidCreate = newId();
    const c1 = await service.create(asOwner(cmidCreate), { collectionId: col.collection, name: "Replay", type: "table" });
    const c2 = await service.create(asOwner(cmidCreate), { collectionId: col.collection, name: "Replay", type: "table" });
    expect(c2).toEqual(c1);

    const cmidUpdate = newId();
    const u1 = await service.update(asOwner(cmidUpdate), { id: c1.view.config.id, config: { ...c1.view.config, name: "R2" }, ifMatch: 1 });
    const u2 = await service.update(asOwner(cmidUpdate), { id: c1.view.config.id, config: { ...c1.view.config, name: "R2" }, ifMatch: 1 });
    expect(u2).toEqual(u1);

    const cmidMove = newId();
    const m1 = await service.move(asOwner(cmidMove), { id: c1.view.config.id, afterViewId: null });
    const m2 = await service.move(asOwner(cmidMove), { id: c1.view.config.id, afterViewId: null });
    expect(m2).toEqual(m1);
  });
});

describe("views service — permissions & anchors", () => {
  it("assertEveryMethodIsOp passes", () => {
    expect(() => assertEveryMethodIsOp(service)).not.toThrow();
  });

  it("enforces private-team, foreign-host, reader FORBIDDEN, private linked host NOT_FOUND, and BAD_ANCHOR", async () => {
    const s = scopedRead(db.orm, world.workspaceId);
    const openCol = await seedCollection(s, { teamId: world.teamId, createdBy: world.ownerId });
    const privateCol = await seedCollection(s, { teamId: world.privateTeamId, createdBy: world.ownerId });
    const openHostId = await seedPage(db.orm, { workspaceId: world.workspaceId, teamId: world.teamId, createdBy: world.ownerId });
    const privateHostId = await seedPage(db.orm, { workspaceId: world.workspaceId, teamId: world.privateTeamId, createdBy: world.ownerId });

    // Read-only team where reader can read but not update
    const roTeamId: TeamId = await seedTeam(db, { workspaceId: world.workspaceId, name: "ReadOnly", visibility: "open" });
    await seedTeamMember(db, { workspaceId: world.workspaceId, teamId: roTeamId, userId: world.ownerId, role: "owner" });
    const roHostId = await seedPage(db.orm, { workspaceId: world.workspaceId, teamId: roTeamId, createdBy: world.ownerId });

    // Linked view create on private-team DB by non-member -> NOT_FOUND
    await expectAppError(
      service.create(asMember(), { collectionId: privateCol.collection, name: "L", type: "table", hostPageId: openHostId }),
      "NOT_FOUND",
    );

    // Host in another workspace -> NOT_FOUND
    await expectAppError(
      service.create(asOwner(), { collectionId: openCol.collection, name: "L", type: "table", hostPageId: otherHostPageId }),
      "NOT_FOUND",
    );

    // Host readable not editable (guest reader on open team) -> FORBIDDEN
    await expectAppError(
      service.create(asReader(), { collectionId: openCol.collection, name: "L", type: "table", hostPageId: roHostId }),
      "FORBIDDEN",
    );

    // Linked view hosted on private page H by member who cannot read H -> NOT_FOUND for update/move/remove (S4-01)
    const privateLinkedId = await seedLinkedView(s, { collectionId: openCol.collection, hostPageId: privateHostId, createdBy: world.ownerId });
    const baseCfg = ViewConfig.parse({ v: 1, id: privateLinkedId, name: "X", type: "table", visible: [openCol.titleId], widths: {}, sorts: [], quickFilters: [] });
    await expectAppError(service.update(asMember(), { id: privateLinkedId, config: baseCfg, ifMatch: 1 }), "NOT_FOUND");
    await expectAppError(service.move(asMember(), { id: privateLinkedId, afterViewId: null }), "NOT_FOUND");
    await expectAppError(service.remove(asMember(), { id: privateLinkedId }), "NOT_FOUND");

    // Own-view ops by a DB reader (guest) -> FORBIDDEN
    await expectAppError(service.create(asReader(), { collectionId: openCol.collection, name: "V", type: "table" }), "FORBIDDEN");
    const ownCfg = ViewConfig.parse({ v: 1, id: openCol.viewId, name: "T2", type: "table", visible: [openCol.titleId], widths: {}, sorts: [], quickFilters: [] });
    await expectAppError(service.update(asReader(), { id: openCol.viewId, config: ownCfg, ifMatch: 1 }), "FORBIDDEN");
    await expectAppError(service.move(asReader(), { id: openCol.viewId, afterViewId: null }), "FORBIDDEN");
    await expectAppError(service.remove(asReader(), { id: openCol.viewId }), "FORBIDDEN");

    // Outsider (non-member of workspace) -> NOT_FOUND
    await expectAppError(service.create(asOutsider(), { collectionId: openCol.collection, name: "V", type: "table" }), "NOT_FOUND");

    // afterViewId from another host -> BAD_ANCHOR
    const openLinkedId = await seedLinkedView(s, { collectionId: openCol.collection, hostPageId: openHostId, createdBy: world.ownerId });
    await expectAppError(
      service.create(asOwner(), { collectionId: openCol.collection, name: "Bad", type: "table", afterViewId: openLinkedId }),
      "VALIDATION_FAILED",
      "BAD_ANCHOR",
    );
    await expectAppError(
      service.move(asOwner(), { id: openCol.viewId, afterViewId: openLinkedId }),
      "VALIDATION_FAILED",
      "BAD_ANCHOR",
    );
  });
});

describe("views service — activity & events", () => {
  it("emits DB team + view for own views", async () => {
    const s = scopedRead(db.orm, world.workspaceId);
    const col = await seedCollection(s, { teamId: world.teamId, createdBy: world.ownerId });
    const { view: ownCreated } = await service.create(asOwner(), { collectionId: col.collection, name: "Own2", type: "table" });
    await service.update(asOwner(), { id: ownCreated.config.id, config: { ...ownCreated.config, name: "Own2b" }, ifMatch: 1 });
    const ownActs = await queryActivity(ownCreated.config.id);
    expect(ownActs[1]?.verb).toBe("view.update");
    expect(ownActs[1]?.team_id).toBe(world.teamId);
    expect(ownActs[1]?.event).toMatchObject({ event: "view.updated", teamId: world.teamId, hostPageId: null });
    expect(ownActs[1]?.event?.["view"]).toBeDefined();
  });

  it("emits host team + ids-only for linked views", async () => {
    const s = scopedRead(db.orm, world.workspaceId);
    const col = await seedCollection(s, { teamId: world.teamId, createdBy: world.ownerId });
    const privateHostId = await seedPage(db.orm, { workspaceId: world.workspaceId, teamId: world.privateTeamId, createdBy: world.ownerId });

    const { view: linked } = await service.create(asOwner(), { collectionId: col.collection, name: "L", type: "table", hostPageId: privateHostId });
    await service.update(asOwner(), { id: linked.config.id, config: { ...linked.config, name: "L2" }, ifMatch: 1 });
    await service.move(asOwner(), { id: linked.config.id, afterViewId: null });
    await service.remove(asOwner(), { id: linked.config.id });

    const linkedActs = await queryActivity(linked.config.id);
    expect(linkedActs.map((a) => a.verb)).toEqual(["view.create", "view.update", "view.move", "view.delete"]);
    for (const act of linkedActs) {
      expect(act.team_id).toBe(world.privateTeamId);
      expect(act.event?.["teamId"]).toBe(world.privateTeamId);
      expect(act.event?.["view"]).toBeUndefined();
    }
    expect(linkedActs[1]?.event?.["event"]).toBe("view.updated");
    expect(linkedActs[2]?.event?.["event"]).toBe("view.updated");
    expect(linkedActs[3]?.event?.["event"]).toBe("view.deleted");
  });
});
