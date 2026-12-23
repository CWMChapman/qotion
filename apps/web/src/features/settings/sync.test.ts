import { describe, expect, it, vi } from "vitest";
import { DEFAULT_THEME, type ThemePrefs } from "@tn/core/contracts";
import { ApiError } from "../../common/api/index.ts";
import { memoryPending } from "./pending.ts";
import { createThemeSync, type ServerPrefs, type ThemeSyncTheme } from "./sync.ts";

function fakeTheme(initial: ThemePrefs): ThemeSyncTheme & { current: () => ThemePrefs } {
  let prefs = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => prefs,
    set: (patch) => {
      prefs = { ...prefs, ...patch };
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    current: () => prefs,
  };
}

const SERVER: ServerPrefs = {
  theme: { v: 1, mode: "dark", accent: "teal", level: "l2" },
  version: 3,
};

describe("createThemeSync", () => {
  it("start applies the server theme without saving it back", async () => {
    const theme = fakeTheme(DEFAULT_THEME);
    const load = vi.fn(async () => SERVER);
    const save = vi.fn(async (): Promise<ServerPrefs> => SERVER);
    const sync = createThemeSync({ theme, load, save });

    await sync.start();
    await sync.flush();

    expect(theme.current()).toMatchObject({ mode: "dark", accent: "teal", level: "l2" });
    expect(save).not.toHaveBeenCalled();
    sync.stop();
  });

  it("a local change saves once, with the current version", async () => {
    const theme = fakeTheme(DEFAULT_THEME);
    const save = vi.fn(async (next: ThemePrefs): Promise<ServerPrefs> => ({ theme: next, version: 4 }));
    const sync = createThemeSync({ theme, load: async () => SERVER, save });
    await sync.start();

    theme.set({ accent: "green" });
    await sync.flush();

    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ accent: "green" }), 3);
    sync.stop();
  });

  it("a stale version rebases the local change on the fresh server look and retries once", async () => {
    const theme = fakeTheme(DEFAULT_THEME);
    const fresh: ServerPrefs = { theme: { v: 1, mode: "light", accent: "rose", level: "l3" }, version: 5 };
    const load = vi.fn<() => Promise<ServerPrefs>>().mockResolvedValueOnce(SERVER).mockResolvedValue(fresh);
    const save = vi
      .fn(async (next: ThemePrefs): Promise<ServerPrefs> => ({ theme: next, version: 6 }))
      .mockRejectedValueOnce(new ApiError("STALE_VERSION", "stale", { status: 409 }));
    const sync = createThemeSync({ theme, load, save });
    await sync.start();

    theme.set({ accent: "green" });
    await sync.flush();

    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ mode: "light", accent: "green", level: "l3" }), 5);
    expect(theme.current()).toMatchObject({ mode: "light", accent: "green", level: "l3" });
    sync.stop();
  });

  it("a failed save keeps the local change, and a later session sends it over the older server value", async () => {
    const pending = memoryPending();
    const offline = fakeTheme(DEFAULT_THEME);
    const failing = vi.fn(async (): Promise<ServerPrefs> => {
      throw new ApiError("INTERNAL", "boom", { status: 500 });
    });
    const first = createThemeSync({ theme: offline, load: async () => SERVER, save: failing, pending });
    await first.start();
    offline.set({ accent: "green" });
    await first.flush();
    expect(offline.current().accent).toBe("green");
    first.stop();

    const theme = fakeTheme(offline.current());
    const save = vi.fn(async (next: ThemePrefs): Promise<ServerPrefs> => ({ theme: next, version: 4 }));
    const second = createThemeSync({ theme, load: async () => SERVER, save, pending });
    await second.start();

    expect(theme.current()).toMatchObject({ mode: "dark", accent: "green" });
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ accent: "green" }), 3);
    expect(pending.read()).toBeNull();
    second.stop();
  });

  it("a late GET after a local set keeps the local choice and then saves it", async () => {
    const theme = fakeTheme(DEFAULT_THEME);
    let answer: (prefs: ServerPrefs) => void = () => {};
    const load = vi.fn(() => new Promise<ServerPrefs>((resolve) => (answer = resolve)));
    const save = vi.fn(async (next: ThemePrefs): Promise<ServerPrefs> => ({ theme: next, version: 4 }));
    const sync = createThemeSync({ theme, load, save });
    const started = sync.start();
    await vi.waitFor(() => expect(load).toHaveBeenCalled());

    theme.set({ mode: "light" });
    answer(SERVER);
    await started;
    await sync.flush();

    expect(theme.current()).toMatchObject({ mode: "light", accent: "teal" });
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ mode: "light" }), 3);
    sync.stop();
  });
});
