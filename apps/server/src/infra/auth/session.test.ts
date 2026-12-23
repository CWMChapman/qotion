import { UserId, Uuid } from "@tn/core/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import { AppError } from "../../errors.ts";
import { newId } from "../../ids.ts";
import { SESSION_EXPIRES_IN_SECONDS } from "./cookies.ts";
import { createAuth } from "./instance.ts";
import { createFakeAuth } from "../../../test/harness/fake-auth.ts";
import { testAuthPlugin } from "./test-auth-plugin.ts";
import { createJar, jarHeaders, type Jar } from "./test-jar.ts";

const appUrl = "http://localhost:4322";
const db = getTestDb();
afterAll(closeTestDb);

function make(google: { clientId: string; clientSecret: string } | null = null) {
  return createAuth({
    db,
    appUrl,
    secret: "s".repeat(40),
    isProduction: false,
    google,
    signupMode: { kind: "open" },
    newId,
    extraPlugins: [testAuthPlugin()],
    testAuth: true,
  });
}

async function signIn(auth: ReturnType<typeof make>, jar: Jar, label: string) {
  const res = await jar.post({ auth: auth, appUrl }, "/api/auth/tn-test-auth/sign-in", {
    email: `${label}-${newId()}@test.local`,
    name: label,
  });
  expect(res.status).toBe(200);
  const { userId } = (await res.json()) as { userId: string };
  return UserId.parse(userId);
}

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    if (err instanceof AppError) return err.code;
    throw err;
  }
  return "no error";
}

describe("device sessions", () => {
  it("lists, resolves, signs out once, and shifts indexes", async () => {
    const auth = make();
    const revoked: { userId: string; sessionId: string }[] = [];
    auth.onSessionRevoked(async (e) => void revoked.push(e));
    const jar = createJar();
    const a = await signIn(auth, jar, "alice");
    const b = await signIn(auth, jar, "bob");

    const accounts = await auth.listAccounts(jarHeaders(jar));
    expect(accounts.map((x) => x.user.id)).toEqual([a, b]);
    expect(accounts.map((x) => x.index)).toEqual([0, 1]);
    expect((await auth.resolveSession(jarHeaders(jar), 0, a)).user.id).toBe(a);
    const sessionId = accounts[0]!.sessionId;
    expect(await auth.isSessionValid(sessionId)).toBe(true);

    const setCookie = await auth.signOut(jarHeaders(jar), 0, a);
    expect(setCookie.getSetCookie().length).toBeGreaterThan(0);
    expect(revoked).toEqual([{ userId: a, sessionId }]);
    expect(await auth.isSessionValid(sessionId)).toBe(false);

    // Same jar (a stale client): A's session is dead, so B is now index 0.
    const after = await auth.listAccounts(jarHeaders(jar));
    expect(after.map((x) => x.user.id)).toEqual([b]);
    expect(await code(auth.resolveSession(jarHeaders(jar), 0, a))).toBe("ACCOUNT_MISMATCH");
    expect((await auth.resolveSession(jarHeaders(jar), 0, b)).accountIndex).toBe(0);
    expect(await code(auth.resolveSession(jarHeaders(jar), 1, b))).toBe("ACCOUNT_NOT_SIGNED_IN");
    expect(await code(auth.signOut(jarHeaders(jar), 0, a))).toBe("ACCOUNT_MISMATCH");
    expect(revoked).toHaveLength(1);
  });

  it("applies the jar from signOut: the account is gone for a client that absorbs Set-Cookie", async () => {
    const auth = make();
    const jar = createJar();
    const a = await signIn(auth, jar, "carol");
    const out = await auth.signOut(jarHeaders(jar), 0, a);
    jar.absorb(new Response(null, { headers: out }));
    expect(jar.cookies.size).toBe(0);
  });

  it("sixth sign-in: only five device accounts are listed (recorded behaviour)", async () => {
    const auth = make();
    const jar = createJar();
    for (let i = 0; i < 6; i += 1) await signIn(auth, jar, `u${i}`);
    const accounts = await auth.listAccounts(jarHeaders(jar));
    // Better Auth's multi-session plugin skips the device cookie for the 6th sign-in (it is not dropped-oldest).
    expect(accounts).toHaveLength(5);
  });

  it("session tokens and verification values are not UUIDs; row ids are", async () => {
    const auth = make({ clientId: "fake-id", clientSecret: "fake-secret" });
    const jar = createJar();
    const a = await signIn(auth, jar, "dave");
    const rows = await db.pool.query<{ id: string; token: string }>(`SELECT id, token FROM session WHERE user_id = $1`, [a]);
    expect(rows.rows).toHaveLength(1);
    expect(Uuid.safeParse(rows.rows[0]!.token).success).toBe(false);
    expect(rows.rows[0]!.token.length).toBeGreaterThanOrEqual(32);
    expect(Uuid.safeParse(rows.rows[0]!.id).success).toBe(true);

    const g = await auth.googleSignIn(new Headers(), "/w/x?y=1");
    const state = new URL(g.url).searchParams.get("state");
    expect(state).toBeTruthy();
    const ver = await db.pool.query<{ value: string }>(`SELECT value FROM verification WHERE identifier LIKE $1 OR identifier = $2`, [
      `%${state}%`,
      state,
    ]);
    expect(ver.rows.length).toBeGreaterThan(0);
    for (const r of ver.rows) expect(Uuid.safeParse(r.value).success).toBe(false);
  });
});

describe("device cookie spoofing", () => {
  it("ignores look-alike _multi- cookies; only <sessionCookieName>_multi- counts", async () => {
    const auth = make();
    const jar1 = createJar();
    const jar2 = createJar();
    const a = await signIn(auth, jar1, "mallory-victim");
    const b = await signIn(auth, jar2, "mallory-attacker");
    const [bName, bValue] = [...jar2.cookies].find(([k]) => k.includes("_multi-"))!;
    for (const evil of ["evil_multi-zzz", `${auth.sessionCookieName}x_multi-zzz`, bName.replace("tn.", "x.")]) {
      const planted = jar1.clone();
      planted.cookies.set(evil, bValue);
      const accounts = await auth.listAccounts(jarHeaders(planted));
      expect(accounts.map((x) => x.user.id)).toEqual([a]);
      expect(await code(auth.resolveSession(jarHeaders(planted), 1, b))).toBe("ACCOUNT_NOT_SIGNED_IN");
    }
    // Control: the genuine name is accepted.
    const real = jar1.clone();
    real.cookies.set(bName, bValue);
    expect((await auth.listAccounts(jarHeaders(real))).map((x) => x.user.id)).toContain(b);
  });
});

describe("handle allowlist", () => {
  it("answers 404 without Set-Cookie for BA endpoints the app does not mount; the session survives", async () => {
    const auth = make();
    const jar = createJar();
    const a = await signIn(auth, jar, "erin");
    const headers = { cookie: jar.header(), origin: appUrl, "content-type": "application/json" };
    const probes: Array<[string, string]> = [
      ["POST", "/api/auth/sign-out"],
      ["GET", "/api/auth/list-sessions"],
      ["GET", "/api/auth/multi-session/list-device-sessions"],
      ["POST", "/api/auth/update-user"],
      ["POST", "/api/auth/tn-test-auth/../sign-out"],
      ["GET", "/api/auth/callback/%67oogle"],
    ];
    for (const [method, path] of probes) {
      const init: RequestInit = method === "POST" ? { method, headers, body: "{}" } : { method, headers };
      const res = await auth.handle(new Request(new URL(path, appUrl), init));
      expect(res.status, `${method} ${path}`).toBe(404);
      expect(res.headers.getSetCookie()).toEqual([]);
    }
    expect((await auth.resolveSession(jarHeaders(jar), 0, a)).user.id).toBe(a);
  });

  it("test-auth endpoints are 404 when the test plugin is off", async () => {
    const auth = createAuth({
      db,
      appUrl,
      secret: "s".repeat(40),
      isProduction: false,
      google: null,
      signupMode: { kind: "open" },
      newId,
      testAuth: false,
    });
    const res = await createJar().post({ auth, appUrl }, "/api/auth/tn-test-auth/sign-in", {
      email: "x@test.local",
      name: "x",
    });
    expect(res.status).toBe(404);
  });
});

describe("session lifetime", () => {
  it("rows expire SESSION_EXPIRES_IN_SECONDS after sign-in (no sliding refresh is wired)", async () => {
    const auth = make();
    const u = await signIn(auth, createJar(), "frank");
    const rows = await db.pool.query<{ secs: number }>(
      `SELECT extract(epoch FROM (expires_at - created_at))::float8 AS secs FROM session WHERE user_id = $1`,
      [u],
    );
    expect(Math.round(rows.rows[0]!.secs)).toBe(SESSION_EXPIRES_IN_SECONDS);
  });
});

describe("googleSignIn", () => {
  it("unconfigured: NOT_FOUND", async () => {
    expect(await code(make().googleSignIn(new Headers(), "/"))).toBe("NOT_FOUND");
  });

  it("rejects a next that is not an in-app path", async () => {
    const auth = make({ clientId: "id", clientSecret: "secret" });
    for (const next of ["//evil.example", "/\\evil", "https://evil.example", "javascript:x"]) {
      expect(await code(auth.googleSignIn(new Headers(), next))).toBe("VALIDATION_FAILED");
    }
  });

  it("builds the Google URL, sets the state cookie and stores the Decision-22 callback paths", async () => {
    const auth = make({ clientId: "fake-id", clientSecret: "fake-secret" });
    const next = "/u/0/w/team?p=1&q=2";
    const { url, setCookie } = await auth.googleSignIn(new Headers(), next);
    const u = new URL(url);
    expect(u.host).toBe("accounts.google.com");
    expect(u.searchParams.get("redirect_uri")).toBe(`${appUrl}/api/auth/callback/google`);
    expect(setCookie.getSetCookie().some((c) => c.startsWith("tn.state="))).toBe(true);

    const state = u.searchParams.get("state")!;
    const res = await db.pool.query<{ value: string }>(`SELECT value FROM verification WHERE identifier LIKE $1`, [`%${state}%`]);
    expect(res.rows).toHaveLength(1);
    const stored = JSON.parse(res.rows[0]!.value) as Record<string, string>;
    const enc = encodeURIComponent(next);
    expect(stored.callbackURL).toBe(`/sign-in/done?next=${enc}`);
    expect(stored.newUserURL).toBe(`/sign-in/done?new=1&next=${enc}`);
    expect(stored.errorURL).toBe("/sign-in?error=google");
  });
});

describe("email endpoints are absent", () => {
  it("POST /api/auth/sign-in/email is not 2xx and sets no cookie", async () => {
    const auth = make();
    const res = await auth.handle(
      new Request(`${appUrl}/api/auth/sign-in/email`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: appUrl },
        body: JSON.stringify({ email: "a@test.local", password: "password1234" }),
      }),
    );
    expect(res.ok).toBe(false);
    expect(res.headers.getSetCookie()).toEqual([]);
  });
});

describe("validSessionIds", () => {
  it("returns only non-revoked, non-expired session ids", async () => {
    const auth = make();
    const jar = createJar();
    const a = await signIn(auth, jar, "valid-a");
    const b = await signIn(auth, jar, "valid-b");
    const accounts = await auth.listAccounts(jarHeaders(jar));
    const sidA = accounts.find((x) => x.user.id === a)!.sessionId;
    const sidB = accounts.find((x) => x.user.id === b)!.sessionId;

    expect(await auth.validSessionIds([])).toEqual(new Set());
    expect(await auth.validSessionIds([sidA, sidB, "missing-id"])).toEqual(new Set([sidA, sidB]));

    await auth.signOut(jarHeaders(jar), 1, b);
    expect(await auth.validSessionIds([sidA, sidB])).toEqual(new Set([sidA]));
  });

  it("fake auth supports validSessionIds and expire without firing onSessionRevoked", async () => {
    const fake = createFakeAuth();
    const revoked: string[] = [];
    fake.onSessionRevoked(async (e) => void revoked.push(e.sessionId));
    const u1 = UserId.parse("01900000-0000-7000-8000-0000000000c1");
    const u2 = UserId.parse("01900000-0000-7000-8000-0000000000c2");
    fake.addDevice("jar", [
      { id: u1, email: "u1@test.local", name: "U1", image: null },
      { id: u2, email: "u2@test.local", name: "U2", image: null },
    ]);
    const accounts = await fake.listAccounts(new Headers({ cookie: "tn-fake=jar" }));
    const sid1 = accounts[0]!.sessionId;
    const sid2 = accounts[1]!.sessionId;

    expect(await fake.validSessionIds([sid1, sid2, "unknown"])).toEqual(new Set([sid1, sid2]));
    fake.expire(sid2);
    expect(await fake.validSessionIds([sid1, sid2])).toEqual(new Set([sid1]));
    expect(revoked).toEqual([]);
  });
});
