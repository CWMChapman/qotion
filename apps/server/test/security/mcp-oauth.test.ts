// MCP grants, tokens and workspace isolation end to end
// through the full composition root. Every case registers its own OAuth client, so consents never interact.
import { ACCOUNT_HEADER, USER_HEADER, UserId, type WorkspaceId } from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { systemCtx } from "../../src/db/ctx.ts";
import { newId } from "../../src/ids.ts";
import type { AuthUser } from "../../src/infra/auth/port.ts";
import { getUsersByIds } from "../../src/modules/identity/index.ts";
import { createMemberService } from "../../src/modules/workspaces/index.ts";
import { createTestWorkspaces, seedMember, seedWorkspace } from "../../src/modules/workspaces/test-helpers.ts";
import { seedPage } from "../harness/content.ts";
import { closeTestDb, getTestDb } from "../harness/db.ts";
import {
  APP_ORIGIN,
  asUser,
  authorizeRaw,
  buildFullApp,
  callTool,
  codeOf,
  createPat,
  exchangeCode,
  listToolNames,
  mcpPost,
  obtainMcpToken,
  pkcePair,
  refreshTokens,
  registerClient,
  registerClientRaw,
  signInTestUser,
  startAuthorize,
  submitConsent,
  type TestUser,
} from "../harness/oauth-flow.ts";

const db = getTestDb();
let app: FastifyInstance;
let alice: TestUser;
let bob: TestUser;
let wsA: Awaited<ReturnType<typeof seedWorkspace>>;
let wsB: Awaited<ReturnType<typeof seedWorkspace>>;
let pageInB: string;
let clientCount = 0;

function authUser(user: TestUser, name: string): AuthUser {
  return { id: user.userId, email: user.email, name, image: null };
}

/** A fresh OAuth client + consent for Alice over `workspaceIds`. */
function tokenFor(workspaceIds: WorkspaceId[]) {
  clientCount += 1;
  return obtainMcpToken(app, { user: alice, workspaceIds, clientName: `Client ${clientCount}` });
}

/** Signs a second user into `base`'s device: the merged cookie jar has both accounts, and the new session is active. */
async function signInOnSameDevice(base: TestUser, label: string): Promise<TestUser> {
  const email = `${label}-${crypto.randomUUID().slice(0, 8)}@test.local`;
  const res = await app.inject({
    method: "POST",
    url: "/api/test/sign-in",
    headers: { origin: APP_ORIGIN, host: new URL(APP_ORIGIN).host, "content-type": "application/json", cookie: base.cookie },
    payload: { email, name: label },
  });
  expect(res.statusCode).toBe(200);
  const { userId } = res.json<{ userId: string }>();
  const jar = new Map(base.cookie.split("; ").map((c) => [c.slice(0, c.indexOf("=")), c.slice(c.indexOf("=") + 1)] as const));
  for (const line of [res.headers["set-cookie"]].flat().map(String)) {
    const [pair = "", ...attrs] = line.split(";");
    const name = pair.slice(0, pair.indexOf("="));
    const value = pair.slice(pair.indexOf("=") + 1);
    if (value === "" || attrs.some((a) => a.trim().toLowerCase() === "max-age=0")) jar.delete(name);
    else jar.set(name, value);
  }
  const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
  return { userId: UserId.parse(userId), email, cookie, headers: {} };
}

/** `user` as the browser pins it: the device cookie plus an account index and user id. */
function pinned(device: TestUser, user: TestUser, index: number): TestUser {
  return { ...user, cookie: device.cookie, headers: { cookie: device.cookie, [ACCOUNT_HEADER]: String(index), [USER_HEADER]: user.userId } };
}

function listUsers(token: string, workspaceId: WorkspaceId) {
  return callTool(app, { token, name: "list_users", args: { workspace_id: workspaceId } });
}

beforeAll(async () => {
  app = await buildFullApp();
  alice = await signInTestUser(app, "alice");
  bob = await signInTestUser(app, "bob");
  wsA = await seedWorkspace(db, { owner: authUser(alice, "alice"), name: "Alpha" });
  wsB = await seedWorkspace(db, { owner: authUser(alice, "alice"), name: "Beta" });
  await seedMember(db, { workspaceId: wsA.workspaceId, userId: bob.userId });
  pageInB = await seedPage(db.orm, { workspaceId: wsB.workspaceId, teamId: wsB.teamId, createdBy: alice.userId, title: "Beta page" });
});

afterAll(async () => {
  await app.close();
  await closeTestDb();
});

describe("a grant belongs to one client and one consent", () => {
  it("rejects a grant row whose client_id differs from the token's client", async () => {
    const token = await tokenFor([wsA.workspaceId]);
    expect((await listUsers(token.accessToken, wsA.workspaceId)).code).toBeNull();
    await db.pool.query(
      `INSERT INTO mcp_grants (id, consent_id, workspace_id, user_id, client_id) VALUES ($1, $2, $3, $4, 'dyn_other_client')`,
      [newId(), token.consentId, wsB.workspaceId, alice.userId],
    );
    expect((await listUsers(token.accessToken, wsB.workspaceId)).code).toBe("FORBIDDEN");
  });

  it("revoking one client's consent leaves another client's token working", async () => {
    const x = await tokenFor([wsA.workspaceId]);
    const y = await tokenFor([wsA.workspaceId]);
    const revoked = await asUser(app, alice, { method: "DELETE", url: `/api/v1/me/mcp-grants/${y.consentId}` });
    expect(revoked.statusCode).toBe(204);
    expect((await listUsers(x.accessToken, wsA.workspaceId)).code).toBeNull();
    expect((await listUsers(y.accessToken, wsA.workspaceId)).code).toBe("FORBIDDEN");
  });

  it("supersedes the old consent on re-consent: old token, refresh token and pending code all die", async () => {
    clientCount += 1;
    const clientId = await registerClient(app, { clientName: `Client ${clientCount}` });
    const old = await obtainMcpToken(app, { user: alice, workspaceIds: [wsA.workspaceId], clientName: "x", clientId });
    const pending = pkcePair();
    const pendingQuery = await startAuthorize(app, { user: alice, clientId, challenge: pending.challenge });
    const pendingCode = codeOf(await submitConsent(app, { user: alice, oauthQuery: pendingQuery, workspaceIds: [wsA.workspaceId] }));
    const next = pkcePair();
    const nextQuery = await startAuthorize(app, { user: alice, clientId, challenge: next.challenge });
    const nextCode = codeOf(await submitConsent(app, { user: alice, oauthQuery: nextQuery, workspaceIds: [wsA.workspaceId, wsB.workspaceId] }));

    expect((await listUsers(old.accessToken, wsB.workspaceId)).code).toBe("FORBIDDEN");
    expect((await listUsers(old.accessToken, wsA.workspaceId)).code).toBe("FORBIDDEN");
    const refreshed = await refreshTokens(app, { clientId, refreshToken: old.refreshToken });
    expect(refreshed.statusCode).toBe(400);
    expect(refreshed.json<{ error: string }>().error).toBe("invalid_grant");
    const stale = await exchangeCode(app, { clientId, code: pendingCode, verifier: pending.verifier });
    expect(stale.statusCode).toBeGreaterThanOrEqual(400);

    const fresh = await exchangeCode(app, { clientId, code: nextCode, verifier: next.verifier });
    expect(fresh.statusCode).toBe(200);
    const accessToken = fresh.json<{ access_token: string }>().access_token;
    expect((await listUsers(accessToken, wsB.workspaceId)).code).toBeNull();
  });

  it("denies the next call after the connection is revoked with DELETE /me/mcp-grants/:id", async () => {
    const token = await tokenFor([wsA.workspaceId]);
    expect((await listUsers(token.accessToken, wsA.workspaceId)).code).toBeNull();
    const res = await asUser(app, alice, { method: "DELETE", url: `/api/v1/me/mcp-grants/${token.consentId}` });
    expect(res.statusCode).toBe(204);
    expect((await listUsers(token.accessToken, wsA.workspaceId)).code).toBe("FORBIDDEN");
  });
});

describe("workspace isolation per call", () => {
  it("denies fetch of a page in a workspace the user is a member of but did not grant", async () => {
    const token = await tokenFor([wsA.workspaceId]);
    expect((await callTool(app, { token: token.accessToken, name: "fetch", args: { id: pageInB } })).code).toBe("FORBIDDEN");
  });

  it("denies an un-granted workspace_id", async () => {
    const token = await tokenFor([wsA.workspaceId]);
    expect((await listUsers(token.accessToken, wsB.workspaceId)).code).toBe("FORBIDDEN");
  });

  it("denies create_pages with a parent in an un-granted workspace", async () => {
    const token = await tokenFor([wsA.workspaceId]);
    const res = await callTool(app, {
      token: token.accessToken,
      name: "create_pages",
      args: { parent: { page_id: pageInB }, pages: [{ title: "Intruder" }] },
    });
    expect(res.code).toBe("FORBIDDEN");
    const rows = await db.pool.query(`SELECT 1 FROM pages WHERE workspace_id = $1 AND title = 'Intruder'`, [wsB.workspaceId]);
    expect(rows.rowCount).toBe(0);
  });
});

describe("registration, redirect and consent input", () => {
  it("refuses a foreign redirect at registration and at authorize", async () => {
    const foreign = await registerClientRaw(app, { clientName: "Evil", redirectUri: "http://evil.example/cb" });
    expect(foreign.statusCode).toBe(400);
    expect(foreign.json<{ error: string }>().error).toBe("invalid_redirect_uri");

    const clientId = await registerClient(app, { clientName: "Honest" });
    const res = await authorizeRaw(app, {
      user: alice,
      clientId,
      challenge: pkcePair().challenge,
      redirectUri: "https://evil.example/cb",
    });
    expect(String(res.headers.location ?? "")).not.toContain("/oauth/consent");
    expect(String(res.headers.location ?? "")).not.toContain("evil.example");
    expect(res.statusCode).toBeGreaterThanOrEqual(300);
  });

  it("rejects a consent with a tampered oauthQuery and leaves the grant rows unchanged", async () => {
    const [first, second] = [await registerClient(app, { clientName: "One" }), await registerClient(app, { clientName: "Two" })];
    const query = await startAuthorize(app, { user: alice, clientId: first, challenge: pkcePair().challenge });
    const tampered = query.replace(`client_id=${first}`, `client_id=${second}`);
    expect(tampered).not.toBe(query);
    const before = await db.pool.query(`SELECT count(*)::int AS n FROM mcp_grants WHERE user_id = $1`, [alice.userId]);
    const res = await submitConsent(app, { user: alice, oauthQuery: tampered, workspaceIds: [wsA.workspaceId] });
    expect(res.statusCode).toBe(400);
    const after = await db.pool.query(`SELECT count(*)::int AS n FROM mcp_grants WHERE user_id = $1`, [alice.userId]);
    expect(after.rows[0]).toEqual(before.rows[0]);
  });

  it("refuses PKCE plain end to end", async () => {
    const clientId = await registerClient(app, { clientName: "Plain" });
    const res = await authorizeRaw(app, { user: alice, clientId, challenge: "plain-verifier-value", method: "plain" });
    expect(String(res.headers.location ?? "")).not.toContain("/oauth/consent");
    expect(res.statusCode).toBeGreaterThanOrEqual(300);
    const grants = await db.pool.query(`SELECT 1 FROM mcp_grants WHERE client_id = $1`, [clientId]);
    expect(grants.rowCount).toBe(0);
  });
});

describe("consent is bound to the device's active session user (account mismatch)", () => {
  it("consent pinned to the non-active account -> 409 ACCOUNT_MISMATCH, no grant rows, no code; the active account still works", async () => {
    const first = await signInTestUser(app, "dev-a");
    const second = await signInOnSameDevice(first, "dev-b");
    const accountA = pinned(second, first, 0);
    const accountB = pinned(second, second, 1);
    const wsFirst = await seedWorkspace(db, { owner: authUser(first, "dev-a") });
    const wsSecond = await seedWorkspace(db, { owner: authUser(second, "dev-b") });

    const clientId = await registerClient(app, { clientName: "Two accounts" });
    // Better Auth issues the code for the active cookie's user: the second account, signed in last.
    const query = await startAuthorize(app, { user: accountB, clientId, challenge: pkcePair().challenge });

    const mismatch = await submitConsent(app, { user: accountA, oauthQuery: query, workspaceIds: [wsFirst.workspaceId] });
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.json<{ error: { code: string } }>().error.code).toBe("ACCOUNT_MISMATCH");
    const grants = await db.pool.query(`SELECT 1 FROM mcp_grants WHERE client_id = $1`, [clientId]);
    expect(grants.rowCount).toBe(0);
    const consents = await db.pool.query(`SELECT 1 FROM oauth_consent WHERE client_id = $1`, [clientId]);
    expect(consents.rowCount).toBe(0);

    const allowed = await submitConsent(app, { user: accountB, oauthQuery: query, workspaceIds: [wsSecond.workspaceId] });
    expect(allowed.statusCode).toBe(200);
    const bound = await db.pool.query(`SELECT user_id FROM mcp_grants WHERE client_id = $1`, [clientId]);
    expect(bound.rows).toEqual([{ user_id: second.userId }]);
  });
});

describe("access loss and agent limits", () => {
  it("answers 401 for a removed member's PAT (access-changed hook wired)", async () => {
    const shared = await seedWorkspace(db, { owner: authUser(alice, "alice") });
    await seedMember(db, { workspaceId: shared.workspaceId, userId: bob.userId });
    const pat = await createPat(app, { user: bob, workspaceId: shared.workspaceId, scope: "read_write" });
    expect((await callTool(app, { token: pat.token, name: "list_users" })).code).toBeNull();
    const removed = await asUser(app, alice, {
      method: "DELETE",
      url: `/api/v1/workspaces/${shared.workspaceId}/members/${bob.userId}`,
    });
    expect(removed.statusCode).toBe(204);
    const res = await mcpPost(app, { token: pat.token, body: { jsonrpc: "2.0", id: 1, method: "tools/list" } });
    expect(res.statusCode).toBe(401);
  });

  it("denies the old PAT of a member who was removed and added back", async () => {
    const shared = await seedWorkspace(db, { owner: authUser(alice, "alice") });
    await seedMember(db, { workspaceId: shared.workspaceId, userId: bob.userId });
    const pat = await createPat(app, { user: bob, workspaceId: shared.workspaceId, scope: "read_write" });
    // Removed behind the hook's back (as if its handler had failed), then re-added later.
    await db.pool.query(`DELETE FROM team_members WHERE workspace_id = $1 AND user_id = $2`, [shared.workspaceId, bob.userId]);
    await db.pool.query(`DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`, [shared.workspaceId, bob.userId]);
    expect((await listUsers(pat.token, shared.workspaceId)).code).toBe("NOT_FOUND");
    await db.pool.query(
      `INSERT INTO workspace_members (workspace_id, user_id, role, created_at) VALUES ($1, $2, 'member', now() + interval '1 minute')`,
      [shared.workspaceId, bob.userId],
    );
    expect((await listUsers(pat.token, shared.workspaceId)).code).toBe("FORBIDDEN");
  });

  it("gives an agent no token or grant operation: no tool, and REST rejects the bearer", async () => {
    const token = await tokenFor([wsA.workspaceId]);
    const names = await listToolNames(app, token.accessToken);
    expect(names.filter((n) => /token|grant|consent|member|invite/.test(n))).toEqual([]);
    const bearer = { authorization: `Bearer ${token.accessToken}`, "x-tn-account": "0", "x-tn-user": alice.userId };
    const attempts = [
      { method: "POST", url: `/api/v1/workspaces/${wsA.workspaceId}/api-tokens`, payload: { name: "x", scope: "read" } },
      { method: "GET", url: "/api/v1/me/mcp-grants" },
      { method: "DELETE", url: `/api/v1/me/mcp-grants/${token.consentId}` },
    ] as const;
    for (const attempt of attempts) {
      const res = await app.inject({ ...attempt, headers: { ...bearer, "content-type": "application/json", origin: APP_ORIGIN } });
      expect(res.statusCode, `${attempt.method} ${attempt.url}`).toBeGreaterThanOrEqual(400);
      expect(res.statusCode).toBeLessThan(500);
    }
    const grants = await db.pool.query(`SELECT 1 FROM mcp_grants WHERE consent_id = $1 AND revoked_at IS NULL`, [token.consentId]);
    expect(grants.rowCount).toBe(1);
  });

  it("returns names only from list_users and keeps workspace.list_members closed to an agent", async () => {
    const token = await tokenFor([wsA.workspaceId]);
    const res = await listUsers(token.accessToken, wsA.workspaceId);
    expect(res.code).toBeNull();
    const users = (res.structured as { users: Array<Record<string, unknown>> }).users;
    expect(users.length).toBe(2);
    for (const entry of users) expect(Object.keys(entry).sort()).toEqual(["id", "name"]);
    expect(res.text).not.toContain(alice.email);
    expect(res.text).not.toContain(bob.email);

    const w = createTestWorkspaces(db);
    const members = createMemberService({
      orm: db.orm,
      write: w.write,
      newId,
      users: { getUsersByIds: (ids) => getUsersByIds(db, ids) },
      hooks: w.hooks,
      access: w.access,
      log: { error: () => undefined },
    });
    const agentCtx = {
      ...systemCtx({ workspaceId: wsA.workspaceId, requestId: newId(), now: new Date(), newId }),
      actor: { kind: "agent" as const, userId: alice.userId, clientId: token.clientId, scope: "read_write" as const },
    };
    await expect(members.list(agentCtx, undefined)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
