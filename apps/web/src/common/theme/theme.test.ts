import { describe, expect, it } from "vitest";
import { THEME_STORAGE_KEY, createThemeStore } from "./theme.ts";
import type { ThemeEnv } from "./theme.ts";

interface ThemeFixture {
  env: ThemeEnv;
  attrs: Map<string, string>;
  stored(): unknown;
  setMatches(matches: boolean): void;
}

function makeEnv(stored: string | null, matches = false): ThemeFixture {
  let current = stored;
  const writes = new Map<string, string>();
  const attrs = new Map<string, string>();
  const listeners = new Set<() => void>();
  const darkQuery = {
    matches,
    addEventListener: (_type: "change", listener: () => void) => {
      listeners.add(listener);
    },
    removeEventListener: (_type: "change", listener: () => void) => {
      listeners.delete(listener);
    },
  };
  const env: ThemeEnv = {
    storage: {
      getItem: (key) => (key === THEME_STORAGE_KEY ? current : null),
      setItem: (key, value) => {
        writes.set(key, value);
        current = value;
      },
    },
    root: {
      setAttribute: (name, value) => {
        attrs.set(name, value);
      },
    },
    darkQuery,
  };
  return {
    env,
    attrs,
    stored: () => JSON.parse(writes.get(THEME_STORAGE_KEY) ?? "null") as unknown,
    setMatches: (value) => {
      darkQuery.matches = value;
      for (const listener of listeners) listener();
    },
  };
}

describe("createThemeStore", () => {
  it("falls back to the defaults on corrupt storage", () => {
    const fixture = makeEnv("{not json");
    const store = createThemeStore(fixture.env);
    expect(store.get()).toEqual({ v: 1, mode: "system", accent: "neutral", level: "l1" });
    expect(fixture.attrs.get("data-theme")).toBe("light");
    expect(fixture.attrs.get("data-accent")).toBe("neutral");
    expect(fixture.attrs.get("data-accent-level")).toBe("l1");
  });

  it("follows the mode with the theme-color meta, and leaves it alone while --bg is unknown", () => {
    const fixture = makeEnv(null);
    const colors: string[] = [];
    let known = false;
    const background = (): string => (known ? `bg-of-${fixture.attrs.get("data-theme")}` : "");
    const store = createThemeStore({ ...fixture.env, themeColor: { background, set: (c) => colors.push(c) } });
    expect(colors).toEqual([]);
    known = true;
    store.set({ mode: "dark" });
    store.set({ mode: "light" });
    expect(colors).toEqual(["bg-of-dark", "bg-of-light"]);
  });

  it("resolves system mode from the dark query", () => {
    const fixture = makeEnv(JSON.stringify({ v: 1, mode: "system", accent: "blue", level: "l1" }), true);
    createThemeStore(fixture.env);
    expect(fixture.attrs.get("data-theme")).toBe("dark");
  });

  it("persists a set field and applies it", () => {
    const fixture = makeEnv(null);
    const store = createThemeStore(fixture.env);
    store.set({ accent: "teal" });
    expect(store.get().accent).toBe("teal");
    expect(fixture.attrs.get("data-accent")).toBe("teal");
    expect(fixture.stored()).toMatchObject({ v: 1, accent: "teal" });
  });

  it("keeps unknown stored fields and values through a set", () => {
    const fixture = makeEnv(JSON.stringify({ v: 1, mode: "dark", accent: "magenta", future: 1 }));
    const store = createThemeStore(fixture.env);
    expect(fixture.attrs.get("data-theme")).toBe("dark");
    expect(fixture.attrs.get("data-accent")).toBe("neutral");
    store.set({ mode: "light" });
    expect(fixture.attrs.get("data-theme")).toBe("light");
    expect(fixture.stored()).toMatchObject({ accent: "magenta", future: 1, mode: "light" });
  });

  it.each([
    ["an unstamped blue (the old default) becomes neutral", { accent: "blue" }, "neutral"],
    ["a blue chosen since stays", { accent: "blue", accentRev: 2 }, "blue"],
    ["another accent stays", { accent: "rose" }, "rose"],
  ])("%s", (_name, stored, accent) => {
    expect(createThemeStore(makeEnv(JSON.stringify(stored)).env).get().accent).toBe(accent);
  });

  it("keeps a blue picked now across a reload", () => {
    const fixture = makeEnv(null);
    createThemeStore(fixture.env).set({ accent: "blue" });
    expect(createThemeStore(makeEnv(JSON.stringify(fixture.stored())).env).get().accent).toBe("blue");
  });

  it("re-applies on a dark-query change only in system mode", () => {
    const fixture = makeEnv(JSON.stringify({ v: 1, mode: "dark", accent: "blue", level: "l1" }), false);
    const store = createThemeStore(fixture.env);
    fixture.setMatches(true);
    expect(fixture.attrs.get("data-theme")).toBe("dark");
    store.set({ mode: "system" });
    expect(fixture.attrs.get("data-theme")).toBe("dark");
    fixture.setMatches(false);
    expect(fixture.attrs.get("data-theme")).toBe("light");
  });

  it("replaces the snapshot when the OS scheme flips in system mode", () => {
    const fixture = makeEnv(null, false);
    const store = createThemeStore(fixture.env);
    const before = store.snapshot();
    expect(before.mode).toBe("light");
    fixture.setMatches(true);
    const after = store.snapshot();
    expect(after).not.toBe(before);
    expect(after.mode).toBe("dark");
  });
});
