import { afterEach, describe, expect, it, vi } from "vitest";
import { activeWorkspace, FIXTURE_WORKSPACE, pagePath, workspacePath } from "./paths.ts";

describe("activeWorkspace", () => {
  it.each([
    { pathname: "/u/1/w/acme/p/x", expected: { n: "1", slug: "acme" } },
    { pathname: "/u/0/w/my-ws", expected: { n: "0", slug: "my-ws" } },
    { pathname: "/u/2/w/team-1/settings/appearance", expected: { n: "2", slug: "team-1" } },
    { pathname: "/sign-in", expected: null },
    { pathname: "/", expected: null },
    { pathname: "/u/0/settings", expected: null },
  ])("parses $pathname", ({ pathname, expected }) => {
    expect(activeWorkspace(pathname)).toEqual(expected);
  });
});

describe("workspacePath and pagePath", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("substitutes active workspace from window.location.pathname", () => {
    vi.stubGlobal("window", { location: { pathname: "/u/1/w/acme/p/x" } });
    expect(workspacePath(FIXTURE_WORKSPACE, "/settings/appearance")).toBe("/u/1/w/acme/settings/appearance");
    expect(pagePath(FIXTURE_WORKSPACE, "page-1", { v: "board" })).toBe("/u/1/w/acme/p/page-1?v=board");
  });

  it("falls back to provided workspace when outside a workspace route", () => {
    vi.stubGlobal("window", { location: { pathname: "/sign-in" } });
    expect(workspacePath(FIXTURE_WORKSPACE)).toBe("/u/0/w/fixtures");
    expect(workspacePath(FIXTURE_WORKSPACE, "/settings/appearance")).toBe("/u/0/w/fixtures/settings/appearance");
  });

  it("falls back to provided workspace when window is undefined", () => {
    expect(workspacePath(FIXTURE_WORKSPACE)).toBe("/u/0/w/fixtures");
  });
});
