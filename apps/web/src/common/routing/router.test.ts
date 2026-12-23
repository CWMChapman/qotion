import { afterEach, describe, expect, it, vi } from "vitest";
import { getLocationSnapshot, matchPattern, matchRoutes, navigate, subscribeToLocation, withQuery } from "./router.ts";
import type { RouteEntry } from "./router.ts";

const PAGE_PATTERN = "/u/:n/w/:slug/p/:pageId";

describe("matchPattern", () => {
  it.each([
    { label: "params", pattern: PAGE_PATTERN, pathname: "/u/0/w/fixtures/p/abc", expected: { n: "0", slug: "fixtures", pageId: "abc" } },
    { label: "trailing slash", pattern: PAGE_PATTERN, pathname: "/u/0/w/fixtures/p/abc/", expected: { n: "0", slug: "fixtures", pageId: "abc" } },
    { label: "percent-decoded segment", pattern: PAGE_PATTERN, pathname: "/u/0/w/fixtures/p/a%20b", expected: { n: "0", slug: "fixtures", pageId: "a b" } },
    { label: "root", pattern: "/", pathname: "/", expected: {} },
  ])("matches $label", ({ pattern, pathname, expected }) => {
    expect(matchPattern(pattern, pathname)).toEqual(expected);
  });

  it.each([
    { label: "an extra segment", pattern: PAGE_PATTERN, pathname: "/u/0/w/fixtures/p/abc/extra" },
    { label: "a missing segment", pattern: PAGE_PATTERN, pathname: "/u/0/w/fixtures/p" },
    { label: "a different static segment", pattern: "/u/:n/settings/:tab", pathname: "/u/0/w/fixtures" },
  ])("returns null for $label", ({ pattern, pathname }) => {
    expect(matchPattern(pattern, pathname)).toBeNull();
  });
});

describe("matchRoutes", () => {
  it("first match wins", () => {
    const entries: RouteEntry[] = [
      { id: "generic", pattern: "/:a/:b/:c/:d", render: () => null },
      { id: "workspace", pattern: "/u/:n/w/:slug", render: () => null },
    ];
    const result = matchRoutes(entries, { pathname: "/u/0/w/fixtures", search: "?v=1" });
    expect(result?.entry.id).toBe("generic");
    expect(result?.match.params).toEqual({ a: "u", b: "0", c: "w", d: "fixtures" });
    expect(result?.match.query.get("v")).toBe("1");
  });
});

describe("withQuery", () => {
  it("deletes undefined keys and sets the rest", () => {
    expect(withQuery("/a?x=1", { x: undefined, v: "2" })).toBe("/a?v=2");
  });
});

describe("subscribeToLocation", () => {
  const realWindow = (globalThis as { window?: unknown }).window;

  function fakeWindow(pathname: string): EventTarget & { location: { pathname: string; search: string }; history: { pushState: unknown; replaceState: (_s: unknown, _t: string, to: string) => void } } {
    const target = new EventTarget() as EventTarget & { location: { pathname: string; search: string }; history: { pushState: unknown; replaceState: (_s: unknown, _t: string, to: string) => void } };
    target.location = { pathname, search: "" };
    target.history = {
      pushState: () => undefined,
      replaceState: (_s, _t, to) => {
        const [path, query = ""] = to.split("?");
        target.location = { pathname: path ?? "/", search: query === "" ? "" : `?${query}` };
      },
    };
    return target;
  }

  afterEach(() => {
    (globalThis as { window?: unknown }).window = realWindow;
  });

  it("navigation before subscribe is seen by the first snapshot", () => {
    const win = fakeWindow("/invite/tok");
    (globalThis as { window?: unknown }).window = win;
    expect(getLocationSnapshot().pathname).toBe("/invite/tok");

    // A child effect navigates before the parent's subscription exists: the event is missed.
    navigate("/invite", { replace: true });
    const unsubscribe = subscribeToLocation(() => undefined);
    expect(getLocationSnapshot().pathname).toBe("/invite");
    unsubscribe();
  });

  it("does not replace the snapshot object when the URL is unchanged", () => {
    (globalThis as { window?: unknown }).window = fakeWindow("/u/0/w/acme");
    const first = subscribeToLocation(() => undefined);
    const before = getLocationSnapshot();
    const second = subscribeToLocation(() => undefined);
    expect(getLocationSnapshot()).toBe(before);
    first();
    second();
  });
});

describe("history entry identity", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keys every navigation and reports push, replace and pop", () => {
    const win = Object.assign(new EventTarget(), {
      location: { pathname: "/a", search: "" },
      history: {
        state: null as unknown,
        pushState(state: unknown, _t: string, to: string) {
          this.state = state;
          win.location = { pathname: to, search: "" };
        },
        replaceState(state: unknown, t: string, to: string) {
          this.pushState(state, t, to);
        },
      },
    });
    vi.stubGlobal("window", win);
    const unsubscribe = subscribeToLocation(() => undefined);

    navigate("/b");
    const pushed = getLocationSnapshot();
    expect(pushed).toMatchObject({ pathname: "/b", action: "push" });
    navigate("/c", { replace: true });
    expect(getLocationSnapshot().action).toBe("replace");
    expect(getLocationSnapshot().key).not.toBe(pushed.key);

    win.history.state = { key: pushed.key };
    win.location = { pathname: "/b", search: "" };
    win.dispatchEvent(new Event("popstate"));
    expect(getLocationSnapshot()).toMatchObject({ key: pushed.key, action: "pop" });
    unsubscribe();
  });
});
