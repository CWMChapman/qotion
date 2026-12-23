import { WorkspaceId } from "@tn/core/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import { newId } from "../../ids.ts";
import { seedUser } from "../identity/test-helpers.ts";
import { createTestWorkspaces, seedMember, seedTeam, seedTeamMember, seedWorkspace, userCtx } from "./test-helpers.ts";

const db = getTestDb();
const { access } = createTestWorkspaces(db);

afterAll(async () => {
  await closeTestDb();
});

async function privateTeamFixture() {
  const seeded = await seedWorkspace(db);
  const inside = await seedMember(db, { workspaceId: seeded.workspaceId });
  const outside = await seedMember(db, { workspaceId: seeded.workspaceId });
  const privateTeam = await seedTeam(db, { workspaceId: seeded.workspaceId, name: "Secret", visibility: "private" });
  await seedTeamMember(db, { workspaceId: seeded.workspaceId, teamId: privateTeam, userId: inside.userId });
  return { ...seeded, inside: inside.userId, outside: outside.userId, privateTeam };
}

describe("visibleTeamIds / accessFacts", () => {
  it("a private team is invisible to a non-team member and visible to its member", async () => {
    const f = await privateTeamFixture();
    const open = await seedTeam(db, { workspaceId: f.workspaceId, name: "Open", visibility: "open" });
    const closed = await seedTeam(db, { workspaceId: f.workspaceId, name: "Closed", visibility: "closed" });

    const outsideSees = await access.visibleTeamIds({ userId: f.outside, workspaceId: f.workspaceId });
    expect(outsideSees).toEqual([f.teamId, open, closed]);
    const insideSees = await access.visibleTeamIds({ userId: f.inside, workspaceId: f.workspaceId });
    expect(insideSees).toEqual([f.teamId, f.privateTeam, open, closed]);
  });

  it("visibleTeamIds for a non-member → []", async () => {
    const f = await privateTeamFixture();
    const stranger = await seedUser(db, { email: `stranger-${newId().slice(-12)}@example.test`, name: "S" });
    await expect(access.visibleTeamIds({ userId: stranger.id, workspaceId: f.workspaceId })).resolves.toEqual([]);
  });

  it("memberTeamIds lists joined teams only, not open ones the user is not in", async () => {
    const f = await privateTeamFixture();
    await seedTeam(db, { workspaceId: f.workspaceId, name: "Open", visibility: "open" });

    await expect(access.memberTeamIds({ userId: f.inside, workspaceId: f.workspaceId })).resolves.toEqual([
      f.teamId,
      f.privateTeam,
    ]);
  });

  it("readablePageTeamIds excludes closed teams the user has not joined", async () => {
    const f = await privateTeamFixture();
    const open = await seedTeam(db, { workspaceId: f.workspaceId, name: "Open", visibility: "open" });
    const closedUnjoined = await seedTeam(db, { workspaceId: f.workspaceId, name: "ClosedU", visibility: "closed" });
    const closedJoined = await seedTeam(db, { workspaceId: f.workspaceId, name: "ClosedJ", visibility: "closed" });
    await seedTeamMember(db, { workspaceId: f.workspaceId, teamId: closedJoined, userId: f.outside });

    await expect(access.readablePageTeamIds({ userId: f.outside, workspaceId: f.workspaceId })).resolves.toEqual([
      f.teamId,
      open,
      closedJoined,
    ]);
    await expect(access.readablePageTeamIds({ userId: f.inside, workspaceId: f.workspaceId })).resolves.toEqual([
      f.teamId,
      f.privateTeam,
      open,
    ]);
    expect(closedUnjoined).toBeDefined();
    const stranger = await seedUser(db, { email: `stranger2-${newId().slice(-12)}@example.test`, name: "S2" });
    await expect(access.readablePageTeamIds({ userId: stranger.id, workspaceId: f.workspaceId })).resolves.toEqual([]);
  });

  it("accessFacts carries membership and, on request, the team with the subject's own team role", async () => {
    const f = await privateTeamFixture();
    await expect(access.accessFacts({ userId: f.inside, workspaceId: f.workspaceId }, f.privateTeam)).resolves.toEqual({
      workspaceId: f.workspaceId,
      membership: { role: "member" },
      team: { id: f.privateTeam, visibility: "private", kind: "team", membership: { role: "member" } },
    });
    await expect(access.accessFacts({ userId: f.outside, workspaceId: f.workspaceId }, f.privateTeam)).resolves.toEqual({
      workspaceId: f.workspaceId,
      membership: { role: "member" },
      team: { id: f.privateTeam, visibility: "private", kind: "team", membership: null },
    });
  });

  it("accessFacts for a non-member → membership null and no team", async () => {
    const f = await privateTeamFixture();
    const stranger = await seedUser(db, { email: `stranger-${newId().slice(-12)}@example.test`, name: "S" });
    await expect(
      access.accessFacts({ userId: stranger.id, workspaceId: f.workspaceId }, f.privateTeam),
    ).resolves.toEqual({ workspaceId: f.workspaceId, membership: null });
  });

  it("accessFacts ignores a team of another workspace", async () => {
    const f = await privateTeamFixture();
    const other = await seedWorkspace(db);
    const facts = await access.accessFacts({ userId: f.userId, workspaceId: f.workspaceId }, other.teamId);
    expect(facts.team).toBeUndefined();
  });
});

describe("scopeCtx / scopeCtxBySlug", () => {
  it("a member gets a ctx pinned to the workspace, by id and by slug", async () => {
    const f = await privateTeamFixture();
    const base = userCtx({ userId: f.inside, workspaceId: WorkspaceId.parse(newId()) });
    await expect(access.scopeCtx(base, f.workspaceId)).resolves.toEqual({ ...base, workspaceId: f.workspaceId });
    await expect(access.scopeCtxBySlug(base, f.slug)).resolves.toEqual({ ...base, workspaceId: f.workspaceId });
  });

  it("a non-member → NOT_FOUND, by id and by slug", async () => {
    const f = await privateTeamFixture();
    const stranger = await seedUser(db, { email: `stranger-${newId().slice(-12)}@example.test`, name: "S" });
    const base = userCtx({ userId: stranger.id, workspaceId: f.workspaceId });
    await expect(access.scopeCtx(base, f.workspaceId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(access.scopeCtxBySlug(base, f.slug)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("an unknown workspace id or slug → NOT_FOUND", async () => {
    const f = await seedWorkspace(db);
    const base = userCtx({ userId: f.userId, workspaceId: f.workspaceId });
    await expect(access.scopeCtx(base, WorkspaceId.parse(newId()))).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(access.scopeCtxBySlug(base, "no-such-slug")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
