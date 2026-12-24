import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  AccountsResponse,
  DeviceAccount,
  ERROR_STATUS,
  ErrorCode,
  GoogleCallbackQuery,
  GoogleSignInRequest,
  GoogleSignInResponse,
  OidcSignInRequest,
  OidcSignInResponse,
  Health,
  LastWorkspaceResponse,
  MailItem,
  MeResponse,
  Meta,
  PrefsResponse,
  PrefsResponseRead,
  PutLastWorkspaceRequest,
  PutPrefsRequest,
  Redirect,
  SafeNextPath,
  TeamSummary,
  TestOutbox,
  TestOutboxQuery,
  TestSignInRequest,
  TestSignInResponse,
  UpdateMeRequest,
  WorkspaceDetail,
  WorkspaceParams,
  WorkspacesResponse,
  WorkspaceSummary,
} from "../../index.ts";

const API_SCHEMAS: ReadonlyArray<readonly [string, z.ZodType]> = [
  ["Health", Health],
  ["Meta", Meta],
  ["SafeNextPath", SafeNextPath],
  ["DeviceAccount", DeviceAccount],
  ["AccountsResponse", AccountsResponse],
  ["GoogleSignInRequest", GoogleSignInRequest],
  ["GoogleSignInResponse", GoogleSignInResponse],
  ["OidcSignInRequest", OidcSignInRequest],
  ["OidcSignInResponse", OidcSignInResponse],
  ["GoogleCallbackQuery", GoogleCallbackQuery],
  ["Redirect", Redirect],
  ["MeResponse", MeResponse],
  ["UpdateMeRequest", UpdateMeRequest],
  ["WorkspaceSummary", WorkspaceSummary],
  ["TeamSummary", TeamSummary],
  ["WorkspacesResponse", WorkspacesResponse],
  ["WorkspaceDetail", WorkspaceDetail],
  ["WorkspaceParams", WorkspaceParams],
  ["PrefsResponse", PrefsResponse],
  ["PutPrefsRequest", PutPrefsRequest],
  ["PutLastWorkspaceRequest", PutLastWorkspaceRequest],
  ["LastWorkspaceResponse", LastWorkspaceResponse],
  ["TestSignInRequest", TestSignInRequest],
  ["TestSignInResponse", TestSignInResponse],
  ["MailItem", MailItem],
  ["TestOutbox", TestOutbox],
  ["TestOutboxQuery", TestOutboxQuery],
];

describe("PrefsResponseRead (tolerant reader)", () => {
  it("keeps known fields and defaults the unknown ones instead of failing", () => {
    const answer = { theme: { v: 1, mode: "dark", accent: "indigo", level: "l9" }, version: 3 };
    expect(PrefsResponse.safeParse(answer).success).toBe(false);
    expect(PrefsResponseRead.parse(answer)).toEqual({
      theme: { v: 1, mode: "dark", accent: "neutral", level: "l1" },
      version: 3,
    });
  });

  it("still rejects a bad version", () => {
    expect(PrefsResponseRead.safeParse({ theme: {}, version: -1 }).success).toBe(false);
  });
});

describe("API v1 contracts", () => {
  it.each(API_SCHEMAS)("%s meta().examples[0] parses", (_name, schema) => {
    const meta = z.globalRegistry.get(schema);
    // GoogleCallbackQuery, TestOutboxQuery and WorkspaceParams are parameter schemas, inlined into the spec (no id).
    if (!["GoogleCallbackQuery", "TestOutboxQuery", "WorkspaceParams"].includes(_name)) expect(meta?.id).toEqual(expect.any(String));
    expect(meta?.description).toEqual(expect.any(String));
    const examples = meta?.examples;
    expect(Array.isArray(examples)).toBe(true);
    if (!Array.isArray(examples)) return;
    expect(examples.length).toBeGreaterThan(0);
    const parsed = schema.safeParse(examples[0]);
    expect(parsed.success).toBe(true);
  });

  describe("TestSignInRequest", () => {
    it("rejects non-@test.local emails", () => {
      const result = TestSignInRequest.safeParse({ email: "a@gmail.com", name: "Ada" });
      expect(result.success).toBe(false);
    });

    it("lowercases and trims valid @test.local emails", () => {
      const result = TestSignInRequest.safeParse({ email: "  Ada@Test.Local ", name: " Ada " });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual({ email: "ada@test.local", name: "Ada" });
      }
    });
  });

  describe("SafeNextPath", () => {
    const cases: ReadonlyArray<readonly [string, string, boolean]> = [
      ["valid workspace path", "/u/0/w/a", true],
      ["root path", "/", true],
      ["scheme-relative URL", "//evil.example", false],
      ["leading slash backslash", "/\\evil", false],
      ["https URL", "https://evil.example", false],
      ["javascript scheme", "javascript:x", false],
      ["embedded backslash", "/a\\b", false],
      ["embedded NUL control char", "/a\u0000", false],
      ["exceeds 2,048 chars", `/${"a".repeat(2048)}`, false],
      // Browsers strip tab/CR/LF, so "/\t/evil" would navigate as "//evil".
      ["tab then slash", "/\t/evil.example", false],
      ["newline then slash", "/\n/evil.example", false],
      ["CR then slash", "/\r/evil.example", false],
      ["leading space", " /x", false],
      ["empty", "", false],
    ];

    it.each(cases)("%s (%s) -> %s", (_label, input, expected) => {
      expect(SafeNextPath.safeParse(input).success).toBe(expected);
    });
  });

  it("Meta tolerates a newer protocol (an old client must still read minClientVersion)", () => {
    const example = (Meta.meta()?.examples as unknown[] | undefined)?.[0];
    expect(Meta.safeParse({ ...(example as object), protocol: 2 }).success).toBe(true);
    expect(Meta.safeParse({ ...(example as object), protocol: 0 }).success).toBe(false);
  });

  it("URL-bearing response fields accept https only", () => {
    expect(GoogleSignInResponse.safeParse({ url: "javascript:alert(1)" }).success).toBe(false);
    expect(GoogleSignInResponse.safeParse({ url: "http://accounts.google.com/x" }).success).toBe(false);
    expect(GoogleSignInResponse.safeParse({ url: "https://accounts.google.com/x" }).success).toBe(true);
    const account = { index: 0, userId: "01950000-0000-7000-8000-000000000001", email: "a@b.c", name: "A" };
    expect(DeviceAccount.safeParse({ ...account, image: "javascript:x" }).success).toBe(false);
    expect(DeviceAccount.safeParse({ ...account, image: "data:image/png;base64,AA" }).success).toBe(false);
    expect(DeviceAccount.safeParse({ ...account, image: "https://lh3.example/a.png" }).success).toBe(true);
    expect(DeviceAccount.safeParse({ ...account, image: null }).success).toBe(true);
  });

  it("ERROR_STATUS has a number for every ErrorCode.options value", () => {
    for (const code of ErrorCode.options) {
      expect(typeof ERROR_STATUS[code]).toBe("number");
    }
  });
});
