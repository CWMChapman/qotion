import { ConsentId } from "@tn/core/contracts";
import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { runInTx } from "../../../db/tx.ts";
import { newId } from "../../../ids.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { scoped } from "../../../db/scoped.ts";
import { insertMember } from "../repo.ts";
import { mcpGrants, workspaceMembers } from "../tables.ts";
import { seedMember, seedWorkspace } from "../test-helpers.ts";
import { createGrantAuth } from "./auth.ts";
import { supersede } from "./repo.ts";

const db = getTestDb();

describe("grants auth", () => {
  afterAll(async () => {
    await closeTestDb();
  });

  it("activeConsentId returns newest active consent and null when older than 90 days", async () => {
    const user = await seedUser(db, { email: `ga1-${newId().slice(-8)}@example.test`, name: "GA1" });
    const ws = await seedWorkspace(db, { owner: user });
    const t1 = FIXED_NOW;
    const t2 = new Date(FIXED_NOW.getTime() + 60_000);
    const c1 = ConsentId.parse(newId());
    const c2 = ConsentId.parse(newId());

    await runInTx(db.pool, async (tx) => {
      await supersede(tx, {
        userId: user.id,
        clientId: "client-x",
        consentId: c1,
        workspaceIds: [ws.workspaceId],
        now: t1,
        newId,
      });
      await supersede(tx, {
        userId: user.id,
        clientId: "client-x",
        consentId: c2,
        workspaceIds: [ws.workspaceId],
        now: t2,
        newId,
      });
    });

    const auth = createGrantAuth({ db, now: () => t2 });
    expect(await auth.activeConsentId(user.id, "client-x")).toBe(c2);

    const day91 = new Date(t2.getTime() + 91 * 24 * 60 * 60 * 1000);
    const expiredAuth = createGrantAuth({ db, now: () => day91 });
    expect(await expiredAuth.activeConsentId(user.id, "client-x")).toBeNull();
  });

  it("grantedWorkspaces returns [] when consentId belongs to a different client", async () => {
    const user = await seedUser(db, { email: `ga2-${newId().slice(-8)}@example.test`, name: "GA2" });
    const ws = await seedWorkspace(db, { owner: user });
    const consentY = ConsentId.parse(newId());

    await runInTx(db.pool, (tx) =>
      supersede(tx, {
        userId: user.id,
        clientId: "client-y",
        consentId: consentY,
        workspaceIds: [ws.workspaceId],
        now: FIXED_NOW,
        newId,
      }),
    );

    const auth = createGrantAuth({ db, now: () => FIXED_NOW });
    expect(await auth.grantedWorkspaces({ consentId: consentY, userId: user.id, clientId: "client-x" })).toEqual([]);
    expect(await auth.grantedWorkspaces({ consentId: consentY, userId: user.id, clientId: "client-y" })).toHaveLength(1);
  });

  it("onAccessChanged revokes grants after member removal and keeps them while still a member", async () => {
    const owner = await seedUser(db, { email: `ga3o-${newId().slice(-8)}@example.test`, name: "Owner" });
    const member = await seedUser(db, { email: `ga3m-${newId().slice(-8)}@example.test`, name: "Member" });
    const ws = await seedWorkspace(db, { owner });
    await seedMember(db, { workspaceId: ws.workspaceId, userId: member.id });
    const consentId = ConsentId.parse(newId());

    await runInTx(db.pool, (tx) =>
      supersede(tx, {
        userId: member.id,
        clientId: "client-z",
        consentId,
        workspaceIds: [ws.workspaceId],
        now: FIXED_NOW,
        newId,
      }),
    );

    const auth = createGrantAuth({ db, now: () => FIXED_NOW });
    await auth.onAccessChanged(member.id, ws.workspaceId);
    expect(await auth.activeConsentId(member.id, "client-z")).toBe(consentId);

    await db.orm
      .delete(workspaceMembers)
      .where(and(eq(workspaceMembers.workspaceId, ws.workspaceId), eq(workspaceMembers.userId, member.id)));

    await auth.onAccessChanged(member.id, ws.workspaceId);
    expect(await auth.activeConsentId(member.id, "client-z")).toBeNull();
    const rows = await db.orm
      .select()
      .from(mcpGrants)
      .where(eq(mcpGrants.consentId, consentId));
    expect(rows[0]?.revokedAt).not.toBeNull();
  });

  it("memberSince returns created_at, null after removal, and newer date after re-add", async () => {
    const owner = await seedUser(db, { email: `ga4o-${newId().slice(-8)}@example.test`, name: "Owner" });
    const member = await seedUser(db, { email: `ga4m-${newId().slice(-8)}@example.test`, name: "Member" });
    const ws = await seedWorkspace(db, { owner });
    await seedMember(db, { workspaceId: ws.workspaceId, userId: member.id });

    const auth = createGrantAuth({ db, now: () => FIXED_NOW });
    const first = await auth.memberSince(member.id, ws.workspaceId);
    expect(first).toEqual(FIXED_NOW);

    await db.orm
      .delete(workspaceMembers)
      .where(and(eq(workspaceMembers.workspaceId, ws.workspaceId), eq(workspaceMembers.userId, member.id)));
    expect(await auth.memberSince(member.id, ws.workspaceId)).toBeNull();

    const later = new Date(FIXED_NOW.getTime() + 120_000);
    await runInTx(db.pool, (tx) => insertMember(scoped(tx, ws.workspaceId), { userId: member.id, role: "member", at: later }));
    const second = await auth.memberSince(member.id, ws.workspaceId);
    expect(second).toEqual(later);
    expect(second!.getTime()).toBeGreaterThan(first!.getTime());
  });
});
