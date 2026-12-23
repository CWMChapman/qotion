import { afterEach, describe, expect, it, vi } from "vitest";
import * as routing from "../../common/routing/index.ts";
import { landingAfterSignIn, navigateAfterSignIn, oauthResumePath, safeNext } from "./next.ts";

const LONG_OAUTH_PATH =
  `/api/auth/oauth2/authorize?response_type=code&client_id=dyn_3f9c1a7e5b2d4c60` +
  `&redirect_uri=${encodeURIComponent("https://claude.ai/api/mcp/auth_callback")}` +
  `&code_challenge=${"a".repeat(64)}&code_challenge_method=S256` +
  `&resource=${encodeURIComponent("https://notes.example.com/mcp")}` +
  `&state=${"b".repeat(128)}&sig=${"c".repeat(64)}&padding=${"d".repeat(600)}`;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("safeNext", () => {
  it.each([
    { raw: "/u/0/w/a", expected: "/u/0/w/a" },
    { raw: "/other", expected: "/other" },
    { raw: LONG_OAUTH_PATH, expected: LONG_OAUTH_PATH },
    { raw: "//evil.com", expected: "/" },
    { raw: "https://evil.com", expected: "/" },
    { raw: "/\\evil", expected: "/" },
    { raw: "javascript:x", expected: "/" },
    { raw: "", expected: "/" },
    { raw: null, expected: "/" },
    { raw: undefined, expected: "/" },
  ])("sanitizes $raw -> $expected", ({ raw, expected }) => {
    expect(safeNext(raw)).toBe(expected);
  });
});

describe("oauthResumePath", () => {
  it("returns byte-identical authorize path when client_id, code_challenge, and sig are present", () => {
    const search = "?client_id=a&code_challenge=b&sig=c&redirect_uri=https%3A%2F%2Fclaude.ai%2Fcb&extra=%20+1";
    expect(oauthResumePath(search)).toBe(`/api/auth/oauth2/authorize${search}`);
  });

  it("returns null when sig, code_challenge, or client_id is missing", () => {
    expect(oauthResumePath("?client_id=a&code_challenge=b")).toBeNull();
    expect(oauthResumePath("?client_id=a&sig=c")).toBeNull();
    expect(oauthResumePath("?code_challenge=b&sig=c")).toBeNull();
    expect(oauthResumePath("")).toBeNull();
  });
});

describe("navigateAfterSignIn", () => {
  it("uses location.assign for /api/ paths including ~1 KB authorize path", () => {
    const assign = vi.fn();
    vi.stubGlobal("window", { location: { assign } });
    const navSpy = vi.spyOn(routing, "navigate").mockImplementation(() => undefined);

    navigateAfterSignIn("/api/auth/oauth2/authorize?x=1");
    expect(assign).toHaveBeenCalledWith("/api/auth/oauth2/authorize?x=1");
    expect(navSpy).not.toHaveBeenCalled();

    navigateAfterSignIn(LONG_OAUTH_PATH);
    expect(assign).toHaveBeenCalledWith(LONG_OAUTH_PATH);
    expect(navSpy).not.toHaveBeenCalled();
  });

  it("uses router navigate for app paths and rejects foreign URLs", () => {
    const assign = vi.fn();
    vi.stubGlobal("window", { location: { assign } });
    const navSpy = vi.spyOn(routing, "navigate").mockImplementation(() => undefined);

    navigateAfterSignIn("/u/0/w/a");
    expect(navSpy).toHaveBeenCalledWith("/u/0/w/a", { replace: true });
    expect(assign).not.toHaveBeenCalled();

    navigateAfterSignIn("https://evil.com");
    expect(navSpy).toHaveBeenCalledWith("/", { replace: true });
    expect(assign).not.toHaveBeenCalled();
  });
});

describe("landingAfterSignIn", () => {
  it.each([
    {
      label: "created user on deep workspace path redirects to personal workspace with same rest",
      input: { next: "/u/0/w/x/settings/appearance", created: true, accountIndex: 0, personalSlug: "me-1" },
      expected: "/u/0/w/me-1/settings/appearance",
    },
    {
      label: "existing user on workspace path updates account index and keeps slug",
      input: { next: "/u/0/w/acme/p/1", created: false, accountIndex: 1, personalSlug: "me-1" },
      expected: "/u/1/w/acme/p/1",
    },
    {
      label: "root path redirects to personal workspace",
      input: { next: "/", created: false, accountIndex: 2, personalSlug: "me-2" },
      expected: "/u/2/w/me-2",
    },
    {
      label: "unsafe next falls back to personal workspace",
      input: { next: "https://evil.com/", created: true, accountIndex: 0, personalSlug: "me-0" },
      expected: "/u/0/w/me-0",
    },
    {
      label: "non-workspace safe path is preserved",
      input: { next: "/other", created: false, accountIndex: 0, personalSlug: "me-0" },
      expected: "/other",
    },
  ])("$label", ({ input, expected }) => {
    expect(landingAfterSignIn(input)).toBe(expected);
  });
});
