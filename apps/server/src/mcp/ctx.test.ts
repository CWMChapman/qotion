import type { ConsentId, PageId, UserId, WorkspaceId } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { assertToolScope, createToolEnv } from "./ctx.ts";
import type { Located, McpAuthPort, McpPrincipal, McpServices } from "./ports.ts";

const USER_ID = "01950000-0000-7000-8000-000000000001" as UserId;
const WS_A = "01950000-0000-7000-8000-00000000000a" as WorkspaceId;
const WS_B = "01950000-0000-7000-8000-00000000000b" as WorkspaceId;
const WS_C = "01950000-0000-7000-8000-00000000000c" as WorkspaceId;
const PAGE_A = "01950000-0000-7000-8000-00000000010a" as PageId;
const PAGE_B = "01950000-0000-7000-8000-00000000010b" as PageId;
const PAGE_C = "01950000-0000-7000-8000-00000000010c" as PageId;
const CONSENT_X = "01950000-0000-7000-8000-000000000201" as ConsentId;
const CONSENT_Y = "01950000-0000-7000-8000-000000000202" as ConsentId;

const T0 = new Date("2026-01-01T00:00:00Z");
const T1 = new Date("2026-01-02T00:00:00Z");
const T2 = new Date("2026-01-03T00:00:00Z");

const LOCATED: Record<string, Located> = {
  [PAGE_A]: { kind: "page", workspaceId: WS_A, pageId: PAGE_A, collectionId: null },
  [PAGE_B]: { kind: "page", workspaceId: WS_B, pageId: PAGE_B, collectionId: null },
  [PAGE_C]: { kind: "page", workspaceId: WS_C, pageId: PAGE_C, collectionId: null },
};

function makeFakePort(opts: {
  memberships?: Map<string, Date>;
  grants?: Array<{ consentId: ConsentId; userId: UserId; clientId: string; workspaceId: WorkspaceId; createdAt: Date }>;
}): McpAuthPort {
  const memberships = opts.memberships ?? new Map<string, Date>([[`${USER_ID}:${WS_A}`, T0], [`${USER_ID}:${WS_B}`, T0]]);
  const grants = opts.grants ?? [{ consentId: CONSENT_X, userId: USER_ID, clientId: "client-x", workspaceId: WS_A, createdAt: T1 }];
  return {
    verifyAccessToken: async () => null,
    verifyApiToken: async () => null,
    grantedWorkspaces: async ({ consentId, userId, clientId }) =>
      grants.filter((g) => g.consentId === consentId && g.userId === userId && g.clientId === clientId)
        .map((g) => ({ workspaceId: g.workspaceId, createdAt: g.createdAt })),
    memberSince: async (userId, workspaceId) => memberships.get(`${userId}:${workspaceId}`) ?? null,
    locate: async (id) => LOCATED[id] ?? null,
  };
}

function makeEnv(principal: McpPrincipal, port: McpAuthPort) {
  return createToolEnv({
    port,
    services: {} as McpServices,
    principal,
    appUrl: "http://localhost:4404",
    now: () => T2,
    newId: () => "mut-1",
    requestId: "req-1",
  });
}

const oauthPrincipal: McpPrincipal = {
  kind: "oauth",
  userId: USER_ID,
  clientId: "client-x",
  consentId: CONSENT_X,
  scope: "read_write",
};

describe("mcp ctx", () => {
  it("resolves target in granted workspace and builds agent ServiceCtx", async () => {
    const env = makeEnv(oauthPrincipal, makeFakePort({}));
    const { ctx, located } = await env.resolve(PAGE_A);
    expect(located.workspaceId).toBe(WS_A);
    expect(ctx.actor).toEqual({
      kind: "agent",
      userId: USER_ID,
      clientId: "client-x",
      scope: "read_write",
    });
    expect(ctx.workspaceId).toBe(WS_A);
    expect(ctx.clientMutationId).toBe("mut-1");
  });

  it("returns FORBIDDEN when user is member of A+B, granted A only, and resolves page in B", async () => {
    const env = makeEnv(oauthPrincipal, makeFakePort({}));
    await expect(env.resolve(PAGE_B)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("returns NOT_FOUND when page is in workspace C where user is not a member", async () => {
    const env = makeEnv(oauthPrincipal, makeFakePort({}));
    await expect(env.resolve(PAGE_C)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("returns FORBIDDEN when explicit workspace_id differs from target workspace", async () => {
    const env = makeEnv(oauthPrincipal, makeFakePort({
      grants: [
        { consentId: CONSENT_X, userId: USER_ID, clientId: "client-x", workspaceId: WS_A, createdAt: T1 },
        { consentId: CONSENT_X, userId: USER_ID, clientId: "client-x", workspaceId: WS_B, createdAt: T1 },
      ],
    }));
    const ctxA = await env.ctxFor(WS_A);
    await expect(env.resolveIn(ctxA, PAGE_B)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("returns WORKSPACE_REQUIRED listing workspace ids when two workspaces are granted and none is specified", async () => {
    const env = makeEnv(oauthPrincipal, makeFakePort({
      grants: [
        { consentId: CONSENT_X, userId: USER_ID, clientId: "client-x", workspaceId: WS_A, createdAt: T1 },
        { consentId: CONSENT_X, userId: USER_ID, clientId: "client-x", workspaceId: WS_B, createdAt: T1 },
      ],
    }));
    await expect(env.ctxFor(undefined)).rejects.toMatchObject({
      code: "WORKSPACE_REQUIRED",
      message: expect.stringContaining(WS_A),
    });
  });

  it("returns FORBIDDEN when grant was revoked", async () => {
    const env = makeEnv(oauthPrincipal, makeFakePort({ grants: [] }));
    await expect(env.ctxFor(WS_A)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("returns FORBIDDEN when principal has Y's consentId but clientId X", async () => {
    const port = makeFakePort({
      grants: [{ consentId: CONSENT_Y, userId: USER_ID, clientId: "client-y", workspaceId: WS_A, createdAt: T1 }],
    });
    const env = makeEnv({ ...oauthPrincipal, consentId: CONSENT_Y }, port);
    await expect(env.ctxFor(WS_A)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("returns FORBIDDEN when grant was created before current membership (removed and re-added)", async () => {
    const port = makeFakePort({
      memberships: new Map([[`${USER_ID}:${WS_A}`, T2]]),
      grants: [{ consentId: CONSENT_X, userId: USER_ID, clientId: "client-x", workspaceId: WS_A, createdAt: T1 }],
    });
    const env = makeEnv(oauthPrincipal, port);
    await expect(env.ctxFor(WS_A)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("rejects a PAT minted before the current membership (removed and re-added) with FORBIDDEN", async () => {
    const stalePat: McpPrincipal = {
      kind: "pat",
      userId: USER_ID,
      tokenId: "tok-old",
      clientId: "pat:tok-old",
      workspaceId: WS_A,
      scope: "read_write",
      createdAt: T1,
    };
    const port = makeFakePort({ memberships: new Map([[`${USER_ID}:${WS_A}`, T2]]) });
    const env = makeEnv(stalePat, port);
    await expect(env.ctxFor(WS_A)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await env.grantedWorkspaceIds()).toEqual([]);
  });

  it("accepts a PAT minted after the current membership", async () => {
    const freshPat: McpPrincipal = {
      kind: "pat",
      userId: USER_ID,
      tokenId: "tok-new",
      clientId: "pat:tok-new",
      workspaceId: WS_A,
      scope: "read_write",
      createdAt: T2,
    };
    const port = makeFakePort({ memberships: new Map([[`${USER_ID}:${WS_A}`, T1]]) });
    const env = makeEnv(freshPat, port);
    await expect(env.ctxFor(WS_A)).resolves.toMatchObject({ workspaceId: WS_A });
    expect(await env.grantedWorkspaceIds()).toEqual([WS_A]);
  });

  it("returns FORBIDDEN when read PAT invokes a write tool", async () => {
    const patPrincipal: McpPrincipal = {
      kind: "pat",
      userId: USER_ID,
      tokenId: "tok-1",
      clientId: "pat:tok-1",
      workspaceId: WS_A,
      scope: "read",
      createdAt: new Date(0),
    };
    expect(() => assertToolScope(patPrincipal, true)).toThrowError(expect.objectContaining({ code: "FORBIDDEN" }));
    expect(() => assertToolScope(patPrincipal, false)).not.toThrow();
  });

  it("returns NOT_FOUND when resolveIn targets an id in workspace C where user is not a member", async () => {
    const env = makeEnv(oauthPrincipal, makeFakePort({}));
    const ctxA = await env.ctxFor(WS_A);
    await expect(env.resolveIn(ctxA, PAGE_C)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
