import { DEFAULT_THEME, PrefsResponseRead, type ThemePrefs } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { PREFS_PATH } from "./ThemeSync.tsx";
import { createThemeSync } from "./sync.ts";

describe("ThemeSync", () => {
  it("talks to the server's user-prefs route", () => {
    expect(PREFS_PATH).toBe("/api/v1/me/prefs");
  });

  it("a load answer with an unknown accent still applies the mode (tolerant reader)", async () => {
    let current: ThemePrefs = DEFAULT_THEME;
    const theme = {
      get: () => current,
      set: (patch: Partial<ThemePrefs>) => {
        current = { ...current, ...patch };
      },
      subscribe: () => () => undefined,
    };
    const answer = { theme: { v: 1, mode: "dark", accent: "indigo", level: "l2" }, version: 3 };
    const sync = createThemeSync({
      theme,
      load: async () => PrefsResponseRead.parse(answer),
      save: async (next, version) => ({ theme: next, version }),
    });
    await sync.start();
    expect(current).toMatchObject({ mode: "dark", accent: "neutral", level: "l2" });
    sync.stop();
  });
});
