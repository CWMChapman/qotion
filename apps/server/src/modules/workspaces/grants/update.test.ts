import { ConsentId, WorkspaceId, type UserId } from "@tn/core/contracts";
import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import type { ActorCtx } from "../../../db/ctx.ts";
import { newId } from "../../../ids.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { createWorkspaceAccess } from "../access.ts";
import { mcpGrants } from "../tables.ts";
import { seedWorkspace } from "../test-helpers.ts";
import { createGrantAuth } from "./auth.ts";
import type { OAuthOps } from "./oauth-ops.ts";
import { createGrantService } from "./service.ts";

const db = getTestDb();
const access = createWorkspaceAccess({ orm: db.orm });

const DAY_MS = 24 * 60 * 60 * 1000;

function fakeOAuth(): OAuthOps & { revoked: number } {
  const calls = { revoked: 0 };
  const oauth: OAuthOps = {
    async validateQuery() {
      return { clientId: "client-1", clientName: "Claude", redirectUri: "https://claude.ai/cb" };
    },
    async acceptConsent() {
      return { redirectUri: "https://claude.ai/cb?code=c1" };
    },
    async revokeTokens() {
      calls.revoked += 1;
    },
    async clientNames(clientIds) {
      return new Map(clientIds.map((id) => [id, `Name:${id}`]));
    },
  };
  return Object.assign(oauth, calls);
}

function actorCtx(userId: UserId, now = FIXED_NOW): ActorCtx {
  return {
    actor: { kind: "user", userId },
    accountIndex: 0,
    sessionId: "s1",
    requestId: newId(),
    clientMutationId: newId(),
    now,
  };
}

async function grantRows(userId: UserId) {
  return db.orm.select().from(mcpGrants).where(and(eq(mcpGrants.userId, userId), eq(mcpGrants.clientId, "client-1")));
}

async function consentFor(userId: UserId, workspaceIds: readonly WorkspaceId[], now = FIXED_NOW): Promise<ConsentId> {
  const oauth = fakeOAuth();
  const service = createGrantService({ db, oauth, access, now: () => now, newId });
  await service.createConsent(actorCtx(userId, now), { workspaceIds: [...workspaceIds], oauthQuery: "q=1", accept: true });
  const rows = await grantRows(userId);
  const first = rows[0];
  if (first === undefined) throw new Error("consent not created");
  return ConsentId.parse(first.consentId);
}

describe("grant update", () => {
  afterAll(async () => {
    await closeTestDb();
  });

  it("adds, removes and re-adds workspaces in place, keeping the consent and its tokens", async () => {
    const user = await seedUser(db, { email: `gu1-${newId().slice(-8)}@example.test`, name: "GU1" });
    const wsA = await seedWorkspace(db, { owner: user, name: "A" });
    const wsB = await seedWorkspace(db, { owner: user, name: "B" });
    const wsC = await seedWorkspace(db, { owner: user, name: "C" });
    const consentId = await consentFor(user.id, [wsA.workspaceId, wsB.workspaceId]);
    const oauth = fakeOAuth();
    const service = createGrantService({ db, oauth, access, now: () => FIXED_NOW, newId });

    const removed = await service.update(actorCtx(user.id), { consentId, workspaceIds: [wsA.workspaceId] });
    expect(removed.consentId).toBe(consentId);
    expect(removed.workspaces).toEqual([{ id: wsA.workspaceId, name: "A" }]);
    const afterRemove = await grantRows(user.id);
    expect(afterRemove.find((r) => r.workspaceId === wsB.workspaceId)?.revokedAt).not.toBeNull();

    const later = new Date(FIXED_NOW.getTime() + 5_000);
    const reAddService = createGrantService({ db, oauth, access, now: () => later, newId });
    const readded = await reAddService.update(actorCtx(user.id, later), {
      consentId,
      workspaceIds: [wsA.workspaceId, wsB.workspaceId, wsC.workspaceId],
    });
    expect(readded.workspaces).toHaveLength(3);
    const afterReAdd = await grantRows(user.id);
    const revived = afterReAdd.find((r) => r.workspaceId === wsB.workspaceId);
    expect(revived?.revokedAt).toBeNull();
    expect(revived?.createdAt.getTime()).toBe(later.getTime());
    expect(revived?.consentedAt?.getTime()).toBe(FIXED_NOW.getTime());
    // Tokens are never revoked by an edit.
    expect(oauth.revoked).toBe(0);
  });

  it("keeps the 90-day cap from the original consent; a stale consent is 404", async () => {
    const user = await seedUser(db, { email: `gu2-${newId().slice(-8)}@example.test`, name: "GU2" });
    const ws = await seedWorkspace(db, { owner: user });
    const consentId = await consentFor(user.id, [ws.workspaceId]);

    const at89 = new Date(FIXED_NOW.getTime() + 89 * DAY_MS);
    const service89 = createGrantService({ db, oauth: fakeOAuth(), access, now: () => at89, newId });
    const edited = await service89.update(actorCtx(user.id, at89), { consentId, workspaceIds: [ws.workspaceId] });
    expect(edited.createdAt).toBe(FIXED_NOW.toISOString());

    const at91 = new Date(FIXED_NOW.getTime() + 91 * DAY_MS);
    const service91 = createGrantService({ db, oauth: fakeOAuth(), access, now: () => at91, newId });
    await expect(service91.update(actorCtx(user.id, at91), { consentId, workspaceIds: [ws.workspaceId] })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("answers 404 for another user's consent and 403 for a workspace the caller cannot grant", async () => {
    const owner = await seedUser(db, { email: `gu3a-${newId().slice(-8)}@example.test`, name: "GU3A" });
    const other = await seedUser(db, { email: `gu3b-${newId().slice(-8)}@example.test`, name: "GU3B" });
    const own = await seedWorkspace(db, { owner });
    const foreignWs = await seedWorkspace(db, { owner: other });
    const consentId = await consentFor(owner.id, [own.workspaceId]);
    const service = createGrantService({ db, oauth: fakeOAuth(), access, now: () => FIXED_NOW, newId });

    const foreignConsent = await consentFor(other.id, [foreignWs.workspaceId]);
    await expect(
      service.update(actorCtx(owner.id), { consentId: foreignConsent, workspaceIds: [own.workspaceId] }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    await expect(
      service.update(actorCtx(owner.id), { consentId, workspaceIds: [own.workspaceId, foreignWs.workspaceId] }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    const rows = await grantRows(owner.id);
    expect(rows.filter((r) => r.revokedAt === null).map((r) => r.workspaceId)).toEqual([own.workspaceId]);
  });

  it("a removed workspace stops answering grant lookups on the next call while the token stays valid", async () => {
    const user = await seedUser(db, { email: `gu4-${newId().slice(-8)}@example.test`, name: "GU4" });
    const wsA = await seedWorkspace(db, { owner: user, name: "A" });
    const wsB = await seedWorkspace(db, { owner: user, name: "B" });
    const consentId = await consentFor(user.id, [wsA.workspaceId, wsB.workspaceId]);
    const oauth = fakeOAuth();
    const service = createGrantService({ db, oauth, access, now: () => FIXED_NOW, newId });
    await service.update(actorCtx(user.id), { consentId, workspaceIds: [wsA.workspaceId] });

    const grantAuth = createGrantAuth({ db, oauth, now: () => FIXED_NOW });
    expect(await grantAuth.activeConsentId(user.id, "client-1")).toBe(consentId);
    const granted = await grantAuth.grantedWorkspaces({ consentId, userId: user.id, clientId: "client-1" });
    expect(granted.map((g) => g.workspaceId)).toEqual([wsA.workspaceId]);
    expect(oauth.revoked).toBe(0);
  });

  it("an edit waiting on a concurrent one sees the rows it inserted and keeps one row per workspace", async () => {
    const user = await seedUser(db, { email: `gu5-${newId().slice(-8)}@example.test`, name: "GU5" });
    const wsA = await seedWorkspace(db, { owner: user, name: "A" });
    const wsB = await seedWorkspace(db, { owner: user, name: "B" });
    const consentId = await consentFor(user.id, [wsA.workspaceId]);
    const service = createGrantService({ db, oauth: fakeOAuth(), access, now: () => FIXED_NOW, newId });
    const holder = await db.pool.connect();
    let edit: Promise<unknown> | undefined;
    try {
      // The holder plays a concurrent edit: it locks the consent's rows, then adds B while the service edit waits.
      await holder.query("BEGIN");
      await holder.query("SELECT id FROM mcp_grants WHERE consent_id = $1 FOR UPDATE", [consentId]);
      edit = service.update(actorCtx(user.id), { consentId, workspaceIds: [wsA.workspaceId, wsB.workspaceId] });
      for (let waiting = 0, tries = 0; waiting < 1; tries += 1) {
        if (tries > 500) throw new Error("the edit never blocked");
        const result = await holder.query("SELECT 1 FROM pg_locks WHERE locktype = 'transactionid' AND NOT granted");
        waiting = result.rowCount ?? 0;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      await holder.query(
        `INSERT INTO mcp_grants (id, consent_id, workspace_id, user_id, client_id, created_at, consented_at)
         SELECT $1, consent_id, $2, user_id, client_id, created_at, consented_at FROM mcp_grants WHERE consent_id = $3 LIMIT 1`,
        [newId(), wsB.workspaceId, consentId],
      );
    } finally {
      await holder.query("COMMIT");
      holder.release();
    }
    await edit;
    const rows = await grantRows(user.id);
    expect(rows.map((r) => r.workspaceId).sort()).toEqual([wsA.workspaceId, wsB.workspaceId].sort());
    expect(rows.every((r) => r.revokedAt === null)).toBe(true);
  });
});
