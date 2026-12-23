import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { activity } from "../../../db/tables.ts";
import { newId } from "../../../ids.ts";
import { deleteMember } from "../members/repo.ts";
import { scoped } from "../../../db/scoped.ts";
import { runInTx } from "../../../db/tx.ts";
import { createTestWorkspaces, seedMember, seedWorkspace, userCtx } from "../test-helpers.ts";
import { createApiTokenAuth, createApiTokenService } from "./public.ts";

const db = getTestDb();
const w = createTestWorkspaces(db);

afterAll(async () => {
  await closeTestDb();
});

describe("apiTokenAuth", () => {
  it("verify returns principal when valid, null after revoke, null when expired", async () => {
    let now = FIXED_NOW;
    const service = createApiTokenService({ db, write: w.write, access: w.access, now: () => now, newId });
    const auth = createApiTokenAuth({ db, write: w.write, now: () => now, newId, workspaces: w.access });

    const ws = await seedWorkspace(db);
    const expiresAt = new Date(FIXED_NOW.getTime() + 3600_000).toISOString();
    const created = await service.create(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      name: "Auth test",
      scope: "read_write",
      expiresAt,
    });
    const raw = created.token ?? "";

    const verified = await auth.verify(raw);
    expect(verified).toMatchObject({
      tokenId: created.info.id,
      userId: ws.userId,
      workspaceId: ws.workspaceId,
      scope: "read_write",
    });

    // Expired
    now = new Date(FIXED_NOW.getTime() + 3600_001);
    expect(await auth.verify(raw)).toBeNull();

    // Non-expiring token revoked
    now = FIXED_NOW;
    const perm = await service.create(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      name: "Revoke test",
      scope: "read",
    });
    const permRaw = perm.token ?? "";
    expect(await auth.verify(permRaw)).not.toBeNull();
    await service.revoke(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), { tokenId: perm.info.id });
    expect(await auth.verify(permRaw)).toBeNull();
  });

  it("verify returns null for malformed token shape without querying the DB", async () => {
    const auth = createApiTokenAuth({ db, write: w.write, now: () => FIXED_NOW, newId, workspaces: w.access });
    const selectSpy = vi.spyOn(db.orm, "select");

    try {
      expect(await auth.verify("not_a_pat")).toBeNull();
      expect(await auth.verify("tn_pat_short")).toBeNull();
      expect(await auth.verify(`tn_pat_${"!".repeat(43)}`)).toBeNull();
      expect(selectSpy).not.toHaveBeenCalled();
    } finally {
      selectSpy.mockRestore();
    }
  });

  it("onAccessChanged revokes tokens for a removed member with a system-actor activity row", async () => {
    const service = createApiTokenService({ db, write: w.write, access: w.access, now: () => FIXED_NOW, newId });
    const auth = createApiTokenAuth({ db, write: w.write, now: () => FIXED_NOW, newId, workspaces: w.access });

    const ws = await seedWorkspace(db);
    const { userId: memberId } = await seedMember(db, { workspaceId: ws.workspaceId, role: "member" });
    const created = await service.create(userCtx({ userId: memberId, workspaceId: ws.workspaceId }), {
      name: "Member token",
      scope: "read",
    });
    const raw = created.token ?? "";

    // Still a member -> no revocation
    await auth.onAccessChanged({ userId: memberId, workspaceId: ws.workspaceId });
    expect(await auth.verify(raw)).not.toBeNull();

    // Remove member and fire onAccessChanged
    await runInTx(db.pool, async (tx) => {
      await deleteMember(scoped(tx, ws.workspaceId), memberId);
    });
    await auth.onAccessChanged({ userId: memberId, workspaceId: ws.workspaceId });

    expect(await auth.verify(raw)).toBeNull();

    const rows = await db.orm
      .select()
      .from(activity)
      .where(
        and(
          eq(activity.workspaceId, ws.workspaceId),
          eq(activity.targetId, created.info.id),
          eq(activity.verb, "api_token.revoked"),
        ),
      );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.actorId).toBe("system");
    expect(rows[0]?.actorKind).toBe("system");

    const nameMap = await auth.names([created.info.id]);
    expect(nameMap.get(created.info.id)).toBe("Member token");
  });
});
