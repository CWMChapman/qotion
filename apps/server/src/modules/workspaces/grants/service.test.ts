import { ConsentId, WorkspaceId, type UserId } from "@tn/core/contracts";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import type { ActorCtx } from "../../../db/ctx.ts";
import { activity } from "../../../db/tables.ts";
import { AppError } from "../../../errors.ts";
import { newId } from "../../../ids.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { createWorkspaceAccess } from "../access.ts";
import { assertEveryMethodIsOp } from "../op.ts";
import { mcpGrants } from "../tables.ts";
import { seedMember, seedWorkspace } from "../test-helpers.ts";
import type { OAuthOps } from "./oauth-ops.ts";
import { createGrantService } from "./service.ts";

const db = getTestDb();
const access = createWorkspaceAccess({ orm: db.orm });

type FakeCall = { op: string; atRevokeDbActive?: number };

function createRecordingOAuth(opts?: {
  onValidate?: (q: string) => { clientId: string; clientName: string; redirectUri: string } | null;
  onRevoke?: () => Promise<void>;
  acceptError?: Error;
}) {
  const calls: FakeCall[] = [];
  const oauth: OAuthOps = {
    async validateQuery(oauthQuery) {
      calls.push({ op: "validateQuery" });
      if (opts?.onValidate !== undefined) return opts.onValidate(oauthQuery);
      return { clientId: "client-1", clientName: "Claude", redirectUri: "https://claude.ai/cb" };
    },
    async acceptConsent(input) {
      calls.push({ op: "acceptConsent" });
      if (opts?.acceptError !== undefined) throw opts.acceptError;
      return { redirectUri: input.accept ? "https://claude.ai/cb?code=c1" : "https://claude.ai/cb?error=access_denied" };
    },
    async revokeTokens() {
      if (opts?.onRevoke !== undefined) await opts.onRevoke();
      else calls.push({ op: "revokeTokens" });
    },
    async clientNames(clientIds) {
      calls.push({ op: "clientNames" });
      return new Map(clientIds.map((id) => [id, `Name:${id}`]));
    },
  };
  return { oauth, calls };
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

function agentActorCtx(userId: UserId): ActorCtx {
  return {
    actor: { kind: "agent", userId, clientId: "client-1", scope: "read_write" },
    accountIndex: null,
    sessionId: null,
    requestId: newId(),
    clientMutationId: newId(),
    now: FIXED_NOW,
  };
}

async function grantsForUser(userId: UserId, clientId: string) {
  return db.orm
    .select()
    .from(mcpGrants)
    .where(and(eq(mcpGrants.userId, userId), eq(mcpGrants.clientId, clientId)));
}

describe("grants service", () => {
  afterAll(async () => {
    await closeTestDb();
  });

  it("assertEveryMethodIsOp passes", () => {
    const { oauth } = createRecordingOAuth();
    const service = createGrantService({ db, oauth, access, now: () => FIXED_NOW, newId });
    assertEveryMethodIsOp(service);
  });

  it("consent A+B creates 2 rows with same consent_id and no activity row", async () => {
    const user = await seedUser(db, { email: `g1-${newId().slice(-8)}@example.test`, name: "G1" });
    const wsA = await seedWorkspace(db, { owner: user, name: "A" });
    const wsB = await seedWorkspace(db, { owner: user, name: "B" });
    const { oauth } = createRecordingOAuth();
    const service = createGrantService({ db, oauth, access, now: () => FIXED_NOW, newId });

    const res = await service.createConsent(actorCtx(user.id), {
      workspaceIds: [wsA.workspaceId, wsB.workspaceId],
      oauthQuery: "q=1",
      accept: true,
    });
    expect(res.redirectUri).toBe("https://claude.ai/cb?code=c1");

    const rows = await grantsForUser(user.id, "client-1");
    expect(rows).toHaveLength(2);
    expect(rows[0]?.consentId).toBe(rows[1]?.consentId);
    expect(rows.every((r) => r.revokedAt === null)).toBe(true);
    expect(new Set(rows.map((r) => r.workspaceId))).toEqual(new Set([wsA.workspaceId, wsB.workspaceId]));

    const actRows = await db.orm
      .select()
      .from(activity)
      .where(inArray(activity.workspaceId, [wsA.workspaceId, wsB.workspaceId]));
    expect(actRows).toHaveLength(0);
  });

  it("re-consent follows validateQuery -> revokeTokens -> tx -> revokeTokens -> acceptConsent", async () => {
    const user = await seedUser(db, { email: `g2-${newId().slice(-8)}@example.test`, name: "G2" });
    const wsA = await seedWorkspace(db, { owner: user, name: "A" });
    const wsB = await seedWorkspace(db, { owner: user, name: "B" });
    const { oauth: initialOauth } = createRecordingOAuth();
    const initialService = createGrantService({ db, oauth: initialOauth, access, now: () => FIXED_NOW, newId });
    await initialService.createConsent(actorCtx(user.id), {
      workspaceIds: [wsA.workspaceId],
      oauthQuery: "q=1",
      accept: true,
    });

    const calls: FakeCall[] = [];
    const { oauth } = createRecordingOAuth({
      onRevoke: async () => {
        const active = (await grantsForUser(user.id, "client-1")).filter((r) => r.revokedAt === null);
        calls.push({ op: "revokeTokens", atRevokeDbActive: active.length });
      },
    });
    const origValidate = oauth.validateQuery;
    oauth.validateQuery = async (q) => {
      calls.push({ op: "validateQuery" });
      return origValidate(q);
    };
    const origAccept = oauth.acceptConsent;
    oauth.acceptConsent = async (i) => {
      calls.push({ op: "acceptConsent" });
      return origAccept(i);
    };

    const t2 = new Date(FIXED_NOW.getTime() + 10_000);
    const service = createGrantService({ db, oauth, access, now: () => t2, newId });
    await service.createConsent(actorCtx(user.id, t2), {
      workspaceIds: [wsA.workspaceId, wsB.workspaceId],
      oauthQuery: "q=2",
      accept: true,
    });

    expect(calls.map((c) => c.op)).toEqual([
      "validateQuery",
      "revokeTokens",
      "revokeTokens",
      "acceptConsent",
    ]);
    // 1st revoke sees 1 old active row; 2nd revoke sees old revoked and 2 new active rows from tx.
    expect(calls[1]?.atRevokeDbActive).toBe(1);
    expect(calls[2]?.atRevokeDbActive).toBe(2);

    const all = await grantsForUser(user.id, "client-1");
    expect(all.filter((r) => r.revokedAt !== null)).toHaveLength(1);
    expect(all.filter((r) => r.revokedAt === null)).toHaveLength(2);
  });

  it("validateQuery null throws VALIDATION_FAILED without calling revokeTokens or changing rows", async () => {
    const user = await seedUser(db, { email: `g3-${newId().slice(-8)}@example.test`, name: "G3" });
    const ws = await seedWorkspace(db, { owner: user });
    const { oauth, calls } = createRecordingOAuth({ onValidate: () => null });
    const service = createGrantService({ db, oauth, access, now: () => FIXED_NOW, newId });

    await expect(
      service.createConsent(actorCtx(user.id), { workspaceIds: [ws.workspaceId], oauthQuery: "bad", accept: true }),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(calls.map((c) => c.op)).toEqual(["validateQuery"]);
    expect(await grantsForUser(user.id, "client-1")).toHaveLength(0);
  });

  it("acceptConsent throw revokes the newly inserted consent rows and rethrows", async () => {
    const user = await seedUser(db, { email: `g4-${newId().slice(-8)}@example.test`, name: "G4" });
    const ws = await seedWorkspace(db, { owner: user });
    const boom = new Error("oauth backend down");
    const { oauth } = createRecordingOAuth({ acceptError: boom });
    const service = createGrantService({ db, oauth, access, now: () => FIXED_NOW, newId });

    await expect(
      service.createConsent(actorCtx(user.id), { workspaceIds: [ws.workspaceId], oauthQuery: "q=1", accept: true }),
    ).rejects.toThrow("oauth backend down");

    const rows = await grantsForUser(user.id, "client-1");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.revokedAt).not.toBeNull();
  });

  it("non-member workspace throws FORBIDDEN and inserts no rows", async () => {
    const user = await seedUser(db, { email: `g5-${newId().slice(-8)}@example.test`, name: "G5" });
    const ownWs = await seedWorkspace(db, { owner: user });
    const otherWs = await seedWorkspace(db);
    const { oauth, calls } = createRecordingOAuth();
    const service = createGrantService({ db, oauth, access, now: () => FIXED_NOW, newId });

    await expect(
      service.createConsent(actorCtx(user.id), {
        workspaceIds: [ownWs.workspaceId, otherWs.workspaceId],
        oauthQuery: "q=1",
        accept: true,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(calls.map((c) => c.op)).toEqual(["validateQuery"]);
    expect(await grantsForUser(user.id, "client-1")).toHaveLength(0);
  });

  it("agent actor on every method throws FORBIDDEN", async () => {
    const user = await seedUser(db, { email: `g6-${newId().slice(-8)}@example.test`, name: "G6" });
    const ws = await seedWorkspace(db, { owner: user });
    await seedMember(db, { workspaceId: ws.workspaceId });
    const { oauth } = createRecordingOAuth();
    const service = createGrantService({ db, oauth, access, now: () => FIXED_NOW, newId });
    const ctx = agentActorCtx(user.id);

    await expect(service.consentInfo(ctx, "q=1")).rejects.toBeInstanceOf(AppError);
    await expect(service.consentInfo(ctx, "q=1")).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      service.createConsent(ctx, { workspaceIds: [ws.workspaceId], oauthQuery: "q=1", accept: true }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(service.list(ctx, undefined)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(service.revoke(ctx, ConsentId.parse(newId()))).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("list returns grouped active connections and revoke revokes both rows and tokens", async () => {
    const user = await seedUser(db, { email: `g7-${newId().slice(-8)}@example.test`, name: "G7" });
    const ws = await seedWorkspace(db, { owner: user, name: "Product" });
    const { oauth } = createRecordingOAuth();
    const service = createGrantService({ db, oauth, access, now: () => FIXED_NOW, newId });

    await service.createConsent(actorCtx(user.id), { workspaceIds: [ws.workspaceId], oauthQuery: "q=1", accept: true });
    const listed = await service.list(actorCtx(user.id), undefined);
    expect(listed.items).toHaveLength(1);
    const consentId = listed.items[0]!.consentId;
    expect(listed.items[0]).toMatchObject({
      clientId: "client-1",
      clientName: "Name:client-1",
      workspaces: [{ id: WorkspaceId.parse(ws.workspaceId), name: "Product" }],
    });

    await service.revoke(actorCtx(user.id), consentId);
    expect((await service.list(actorCtx(user.id), undefined)).items).toHaveLength(0);
  });
});
