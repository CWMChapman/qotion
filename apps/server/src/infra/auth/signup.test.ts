import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import { newId } from "../../ids.ts";
import { createAuth } from "./instance.ts";
import { signupDecision, type SignupGateFn, type SignupMode } from "./signup.ts";
import { testAuthPlugin } from "./test-auth-plugin.ts";
import { createJar } from "./test-jar.ts";

const domains: SignupMode = { kind: "domains", domains: ["a.com"] };
const open: SignupMode = { kind: "open" };
const invite: SignupMode = { kind: "invite-only" };

describe("signupDecision", () => {
  const yes = async () => true;
  const no = async () => false;
  const boom = async (): Promise<boolean> => {
    throw new Error("gate down");
  };
  const rows: { name: string; mode: SignupMode; email: string; verified: boolean; gate: SignupGateFn | null; want: boolean }[] = [
    { name: "open allows", mode: open, email: "x@anything.org", verified: true, gate: null, want: true },
    { name: "unverified is denied in open", mode: open, email: "x@anything.org", verified: false, gate: null, want: false },
    { name: "domains: exact", mode: domains, email: "x@a.com", verified: true, gate: null, want: true },
    { name: "domains: case-insensitive", mode: domains, email: "x@A.com", verified: true, gate: null, want: true },
    { name: "domains: suffix attack", mode: domains, email: "x@a.com.evil.example", verified: true, gate: null, want: false },
    { name: "domains: prefix attack", mode: domains, email: "x@evil-a.com", verified: true, gate: null, want: false },
    { name: "domains: subdomain", mode: domains, email: "x@sub.a.com", verified: true, gate: null, want: false },
    { name: "domains: unverified", mode: domains, email: "x@a.com", verified: false, gate: null, want: false },
    { name: "domains: no @", mode: domains, email: "a.com", verified: true, gate: null, want: false },
    { name: "domains: empty entry never matches", mode: { kind: "domains", domains: [""] }, email: "x@", verified: true, gate: null, want: false },
    { name: "invite-only: no gate", mode: invite, email: "x@a.com", verified: true, gate: null, want: false },
    { name: "invite-only: gate throws", mode: invite, email: "x@a.com", verified: true, gate: boom, want: false },
    { name: "invite-only: gate false", mode: invite, email: "x@a.com", verified: true, gate: no, want: false },
    { name: "invite-only: gate true", mode: invite, email: "x@a.com", verified: true, gate: yes, want: true },
    { name: "invite-only: gate true but unverified", mode: invite, email: "x@a.com", verified: false, gate: yes, want: false },
  ];
  it.each(rows)("$name", async ({ mode, email, verified, gate, want }) => {
    expect(await signupDecision(mode, email, { verified, gate })).toBe(want);
  });
});

describe("signup modes through Better Auth", () => {
  const appUrl = "http://localhost:4322";
  const db = getTestDb();
  const make = (signupMode: SignupMode) =>
    createAuth({
      db,
      appUrl,
      secret: "s".repeat(40),
      isProduction: false,
      google: null,
      signupMode,
      newId,
      extraPlugins: [testAuthPlugin()],
      testAuth: true,
    });
  const email = `signup-${newId()}@test.local`;
  beforeAll(async () => {
    // An existing user, created while sign-up was open.
    const res = await createJar().post({ auth: make(open), appUrl }, "/api/auth/tn-test-auth/sign-in", { email, name: "Old" });
    expect(res.status).toBe(200);
  });
  afterAll(closeTestDb);

  it("invite-only: a new email is refused with SIGNUP_CLOSED, an existing user still signs in", async () => {
    const auth = make(invite);
    const fresh = await createJar().post({ auth, appUrl }, "/api/auth/tn-test-auth/sign-in", {
      email: `new-${newId()}@test.local`,
      name: "New",
    });
    expect(fresh.status).toBe(403);
    expect(await fresh.json()).toMatchObject({ code: "SIGNUP_CLOSED" });
    const existing = await createJar().post({ auth, appUrl }, "/api/auth/tn-test-auth/sign-in", { email, name: "Old" });
    expect(existing.status).toBe(200);
    expect(await existing.json()).toMatchObject({ created: false });
  });

  it("invite-only: a gate that allows lets a new email in", async () => {
    const auth = make(invite);
    auth.setSignupGate(async () => true);
    const res = await createJar().post({ auth, appUrl }, "/api/auth/tn-test-auth/sign-in", {
      email: `gated-${newId()}@test.local`,
      name: "G",
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ created: true });
  });
});
