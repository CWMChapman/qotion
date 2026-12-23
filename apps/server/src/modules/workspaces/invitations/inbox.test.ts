import type { InvitationId, UserId, WorkspaceId } from "@tn/core/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { newId } from "../../../ids.ts";
import { getUsersByIds } from "../../identity/index.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { assertEveryMethodIsOp } from "../op.ts";
import { createTestWorkspaces, seedWorkspace, userCtx } from "../test-helpers.ts";
import { createInvitationInbox } from "./inbox-service.ts";
import { createInvitationService } from "./service.ts";

const db = getTestDb();
const w = createTestWorkspaces(db);
const identity = { getUsersByIds: (conn: Parameters<typeof getUsersByIds>[0], ids: UserId[]) => getUsersByIds(conn, ids) };

const invitations = createInvitationService({
  db,
  write: w.write,
  jobs: w.write.jobs,
  env: { inviteSecret: "test-secret-for-inbox-tests-0123", appUrl: "http://localhost:4346" },
  identity,
  access: w.access,
  now: () => FIXED_NOW,
  newId,
  log: { info: () => undefined, warn: () => undefined, error: () => undefined },
});

const inbox = createInvitationInbox({ db, write: w.write, identity, newId, now: () => FIXED_NOW });

async function verifiedUser(tag: string) {
  return seedUser(db, { email: `${tag}-${newId().slice(-12)}@example.test`, name: tag, emailVerified: true });
}

function tokenOf(link: string): string {
  return link.split("/invite/")[1] ?? "";
}

async function inviteByEmail(
  ownerId: UserId,
  workspaceId: WorkspaceId,
  email: string,
): Promise<{ id: InvitationId; token: string }> {
  const created = await invitations.create(userCtx({ userId: ownerId, workspaceId }), {
    email,
    role: "member",
    mode: "strict",
  });
  return { id: created.invitation.id, token: tokenOf(created.link) };
}

afterAll(async () => {
  await closeTestDb();
});

describe("invitation inbox", () => {
  it("every exported method is a selfOp", () => {
    expect(() => assertEveryMethodIsOp(inbox)).not.toThrow();
  });

  it("lists only invitations for the caller's verified email", async () => {
    const ws = await seedWorkspace(db);
    const invitee = await verifiedUser("listed");
    await inviteByEmail(ws.userId, ws.workspaceId, invitee.email);

    const mine = await inbox.listMine(userCtx({ userId: invitee.id, workspaceId: ws.workspaceId }), undefined);
    expect(mine.items).toHaveLength(1);
    expect(mine.items[0]?.workspaceName).toBe("Test workspace");
  });

  it("an unverified user sees no invitations", async () => {
    const ws = await seedWorkspace(db);
    const unverified = await seedUser(db, { email: `unverified-${newId().slice(-12)}@example.test`, name: "Unverified" });
    await inviteByEmail(ws.userId, ws.workspaceId, unverified.email);

    const mine = await inbox.listMine(userCtx({ userId: unverified.id, workspaceId: ws.workspaceId }), undefined);
    expect(mine.items).toEqual([]);
  });

  it("accepts by id, and refuses another user's invitation id", async () => {
    const ws = await seedWorkspace(db);
    const invitee = await verifiedUser("accept");
    const other = await verifiedUser("other");
    const mine = await inviteByEmail(ws.userId, ws.workspaceId, invitee.email);
    const theirs = await inviteByEmail(ws.userId, ws.workspaceId, other.email);

    const accepted = await inbox.acceptById(userCtx({ userId: invitee.id, workspaceId: ws.workspaceId }), {
      invitationId: mine.id,
    });
    expect(accepted.workspaceId).toBe(ws.workspaceId);
    await expect(
      inbox.acceptById(userCtx({ userId: invitee.id, workspaceId: ws.workspaceId }), { invitationId: theirs.id }),
    ).rejects.toMatchObject({ code: "INVITE_EMAIL_MISMATCH" });
  });

  it("declines by id and by token; a link-only invite cannot be declined", async () => {
    const ws = await seedWorkspace(db);
    const invitee = await verifiedUser("decline");
    const byId = await inviteByEmail(ws.userId, ws.workspaceId, invitee.email);
    await inbox.declineById(userCtx({ userId: invitee.id, workspaceId: ws.workspaceId }), { invitationId: byId.id });

    const byToken = await inviteByEmail(ws.userId, ws.workspaceId, invitee.email);
    await inbox.declineByToken(userCtx({ userId: invitee.id, workspaceId: ws.workspaceId }), { token: byToken.token });

    const linkOnly = await invitations.create(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      role: "member",
      mode: "any",
    });
    await expect(
      inbox.declineByToken(userCtx({ userId: invitee.id, workspaceId: ws.workspaceId }), {
        token: tokenOf(linkOnly.link),
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("a declined invitation cannot be accepted; re-inviting after a decline works", async () => {
    const ws = await seedWorkspace(db);
    const invitee = await verifiedUser("reinstate");
    const first = await inviteByEmail(ws.userId, ws.workspaceId, invitee.email);
    await inbox.declineById(userCtx({ userId: invitee.id, workspaceId: ws.workspaceId }), { invitationId: first.id });

    await expect(
      inbox.acceptById(userCtx({ userId: invitee.id, workspaceId: ws.workspaceId }), { invitationId: first.id }),
    ).rejects.toMatchObject({ code: "INVITE_REVOKED" });

    const again = await inviteByEmail(ws.userId, ws.workspaceId, invitee.email);
    expect(again.id).not.toBe(first.id);
    const mine = await inbox.listMine(userCtx({ userId: invitee.id, workspaceId: ws.workspaceId }), undefined);
    expect(mine.items).toHaveLength(1);
    expect(mine.items[0]?.id).toBe(again.id);
  });
});
