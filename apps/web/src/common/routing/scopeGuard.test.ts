import { afterEach, describe, expect, it, vi } from "vitest";
import { read, write } from "./navDepth.ts";
import { navigate } from "./router.ts";
import { installScopeGuard } from "./scopeGuard.ts";

interface Entry {
  key: string;
  path: string;
}

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key: string) => values.get(key) ?? null,
    key: (index: number) => [...values.keys()][index] ?? null,
    removeItem: (key: string) => void values.delete(key),
    setItem: (key: string, value: string) => void values.set(key, value),
  };
}

function fakeWindow(pathname: string): EventTarget & {
  location: { pathname: string; search: string };
  history: {
    state: unknown;
    pushState: (state: unknown, title: string, to: string) => void;
    replaceState: (state: unknown, title: string, to: string) => void;
    back: () => void;
  };
  sessionStorage: Storage;
} {
  const target = new EventTarget();
  const entries: Entry[] = [{ key: "initial", path: pathname }];
  let index = 0;
  const location = { pathname, search: "" };

  function setPath(to: string): void {
    const [path = "/", query = ""] = to.split("?");
    location.pathname = path;
    location.search = query === "" ? "" : `?${query}`;
  }

  const win = Object.assign(target, {
    location,
    sessionStorage: memoryStorage(),
    history: {
      get state(): unknown {
        return { key: entries[index]?.key ?? "initial" };
      },
      pushState(state: unknown, _title: string, to: string): void {
        const key = typeof state === "object" && state !== null && "key" in state ? String(state.key) : "initial";
        entries.splice(index + 1);
        entries.push({ key, path: to });
        index = entries.length - 1;
        setPath(to);
      },
      replaceState(state: unknown, _title: string, to: string): void {
        const key = typeof state === "object" && state !== null && "key" in state ? String(state.key) : "initial";
        entries[index] = { key, path: to };
        setPath(to);
      },
      back(): void {
        if (index === 0) return;
        index -= 1;
        setPath(entries[index]?.path ?? "/");
        target.dispatchEvent(new Event("popstate"));
      },
    },
  });
  return win;
}

type FakeWindow = ReturnType<typeof fakeWindow>;

function keyOf(win: FakeWindow): string {
  const state = win.history.state;
  if (typeof state === "object" && state !== null && "key" in state) return String(state.key);
  return "initial";
}

/** Records the depth of the entry the next Back will land on. */
function setDepth(key: string, depth: number): void {
  write({ v: 1, current: depth, byKey: { ...read().byKey, [key]: depth } });
}

function install(win: FakeWindow): { routerPops: string[]; uninstall: () => void } {
  vi.stubGlobal("window", win);
  const uninstall = installScopeGuard(win as unknown as Window);
  const routerPops: string[] = [];
  win.addEventListener("popstate", () => routerPops.push(win.location.pathname));
  return { routerPops, uninstall };
}

describe("installScopeGuard", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("Back into another workspace is replaced with the current scope's home", () => {
    const win = fakeWindow("/u/0/w/a");
    const { routerPops, uninstall } = install(win);
    navigate("/u/0/w/a/settings");
    setDepth(keyOf(win), 1);
    navigate("/u/0/w/b", { replace: true });

    win.history.back();

    expect(win.location.pathname).toBe("/u/0/w/b");
    expect(routerPops).toEqual([]);
    // The replaced entry is the first one: the router's next replace must not inherit the depth it left.
    expect(read().current).toBe(0);
    uninstall();
  });

  it("with no scope yet, a scoped pop renders and becomes the scope", () => {
    const win = fakeWindow("/sign-in");
    const { routerPops, uninstall } = install(win);
    win.history.pushState({ key: "k1" }, "", "/u/0/w/a");
    win.history.pushState({ key: "k2" }, "", "/invite/t");

    win.history.back();
    expect(routerPops).toEqual(["/u/0/w/a"]);

    navigate("/u/0/w/b");
    setDepth(keyOf(win), 1);
    win.history.back();
    expect(win.location.pathname).toBe("/u/0/w/b");
    uninstall();
  });

  it("keeps skipping while the target entry has depth > 0, then lands on the current scope", () => {
    const win = fakeWindow("/u/0/w/b");
    const { routerPops, uninstall } = install(win);
    navigate("/u/0/w/a");
    setDepth(keyOf(win), 1);
    navigate("/u/0/w/a/x");
    setDepth(keyOf(win), 2);
    navigate("/u/0/w/b");
    setDepth(keyOf(win), 3);

    win.history.back();

    expect(win.location.pathname).toBe("/u/0/w/b");
    expect(routerPops).toEqual(["/u/0/w/b"]);
    uninstall();
  });

  it("an account index change counts as a foreign scope", () => {
    const win = fakeWindow("/u/0/w/a");
    const { routerPops, uninstall } = install(win);
    navigate("/u/0/w/b");
    setDepth(keyOf(win), 1);
    navigate("/u/1/w/a", { replace: true });

    win.history.back();

    expect(win.location.pathname).toBe("/u/1/w/a");
    expect(routerPops).toEqual([]);
    uninstall();
  });

  it("same-scope pops pass through to the router", () => {
    const win = fakeWindow("/u/0/w/a");
    const { routerPops, uninstall } = install(win);
    navigate("/u/0/w/a/p/x");

    win.history.back();

    expect(win.location.pathname).toBe("/u/0/w/a");
    expect(routerPops).toEqual(["/u/0/w/a"]);
    uninstall();
  });

  it("unscoped URLs pass through and do not change the current scope", () => {
    const win = fakeWindow("/sign-in");
    const { routerPops, uninstall } = install(win);
    navigate("/u/0/w/a");

    win.history.back();

    expect(win.location.pathname).toBe("/sign-in");
    expect(routerPops).toEqual(["/sign-in"]);
    uninstall();
  });
});
