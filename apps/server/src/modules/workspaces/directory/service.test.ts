import { afterAll, describe, expect, it } from "vitest";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import type { ServiceCtx } from "../../../db/ctx.ts";
import { newId } from "../../../ids.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { getUsersByIds } from "../../identity/index.ts";
import { createWorkspaceAccess } from "../access.ts";
import { assertEveryMethodIsOp } from "../op.ts";
import { seedMember, seedWorkspace, userCtx } from "../test-helpers.ts";
import { createMemberDirectory } from "./service.ts";

const db = getTestDb();
const access = createWorkspaceAccess({ orm: db.orm });
const directory = createMemberDirectory({
  db,
  access,
  getUsersByIds: (ids) => getUsersByIds(db, ids),
});

describe("member directory service", () => {
  afterAll(async () => {
    await closeTestDb();
  });

  it("assertEveryMethodIsOp passes", () => {
    assertEveryMethodIsOp(directory);
  });

  it("member and agent (scope read) get { userId, name }[] with no email or role key", async () => {
    const owner = await seedUser(db, { email: `dir-o-${newId().slice(-8)}@example.test`, name: "Ada Lovelace" });
    const member = await seedUser(db, { email: `dir-m-${newId().slice(-8)}@example.test`, name: "Grace Hopper" });
    const ws = await seedWorkspace(db, { owner });
    await seedMember(db, { workspaceId: ws.workspaceId, userId: member.id });

    const userResult = await directory.names(userCtx({ userId: member.id, workspaceId: ws.workspaceId }), undefined);
    expect(userResult).toEqual([
      { userId: owner.id, name: "Ada Lovelace" },
      { userId: member.id, name: "Grace Hopper" },
    ]);
    for (const entry of userResult) {
      expect("email" in entry).toBe(false);
      expect("role" in entry).toBe(false);
    }

    const agentCtx: ServiceCtx = {
      actor: { kind: "agent", userId: member.id, clientId: "client-1", scope: "read" },
      accountIndex: null,
      sessionId: null,
      requestId: newId(),
      clientMutationId: newId(),
      now: FIXED_NOW,
      workspaceId: ws.workspaceId,
    };
    const agentResult = await directory.names(agentCtx, undefined);
    expect(agentResult).toEqual(userResult);
    for (const entry of agentResult) {
      expect("email" in entry).toBe(false);
      expect("role" in entry).toBe(false);
    }
  });

  it("non-member throws NOT_FOUND", async () => {
    const outsider = await seedUser(db, { email: `dir-x-${newId().slice(-8)}@example.test`, name: "Outsider" });
    const ws = await seedWorkspace(db);

    await expect(
      directory.names(userCtx({ userId: outsider.id, workspaceId: ws.workspaceId }), undefined),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
