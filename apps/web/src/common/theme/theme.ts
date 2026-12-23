// Theme store: data attributes on <html>, stored in localStorage `tn:v1:theme`.
// Reads are tolerant (parseThemePrefs never throws); writes merge into the raw stored object so
// fields and values this build does not know survive an unrelated change.
import { parseStoredThemePrefs, parseThemePrefs, stampTheme } from "@tn/core/contracts";
import type { ThemePrefs } from "@tn/core/contracts";

export const THEME_STORAGE_KEY = "tn:v1:theme";

export interface ThemeEnv {
  storage: Pick<Storage, "getItem" | "setItem">;
  root: Pick<HTMLElement, "setAttribute">;
  darkQuery: {
    matches: boolean;
    addEventListener(type: "change", listener: () => void): void;
    removeEventListener(type: "change", listener: () => void): void;
  };
  /** The browser chrome colour (meta theme-color); `background` is the resolved --bg, "" when unknown. */
  themeColor?: { background(): string; set(color: string): void };
}

/** One immutable object per change, so useSyncExternalStore re-renders on OS scheme flips too. */
export interface ThemeSnapshot {
  readonly prefs: ThemePrefs;
  readonly mode: "light" | "dark";
}

export interface ThemeStore {
  snapshot(): ThemeSnapshot;
  get(): ThemePrefs;
  mode(): "light" | "dark";
  set(patch: Partial<Omit<ThemePrefs, "v">>): void;
  subscribe(listener: () => void): () => void;
  dispose(): void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readRaw(storage: ThemeEnv["storage"]): Record<string, unknown> {
  const stored = storage.getItem(THEME_STORAGE_KEY);
  if (stored === null) return {};
  try {
    const parsed: unknown = JSON.parse(stored);
    return isRecord(parsed) ? { ...parsed } : {};
  } catch {
    return {};
  }
}

/**
 * Stamps the stored theme, dropping a blue that nobody chose (rule: parseStoredThemePrefs). Other stored
 * fields and unknown values are kept. The boot script does the same.
 */
function dropUnchosenBlue(stored: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = stampTheme(stored);
  if (stored["accent"] === "blue" && parseStoredThemePrefs(stored).accent !== "blue") delete next["accent"];
  return next;
}

export function createThemeStore(env: ThemeEnv): ThemeStore {
  let raw = dropUnchosenBlue(readRaw(env.storage));
  let prefs: ThemePrefs = parseThemePrefs(raw);
  const listeners = new Set<() => void>();

  const resolvedMode = (): "light" | "dark" => {
    if (prefs.mode !== "system") return prefs.mode;
    return env.darkQuery.matches ? "dark" : "light";
  };

  let snapshot: ThemeSnapshot = { prefs, mode: resolvedMode() };

  const apply = (): void => {
    snapshot = { prefs, mode: resolvedMode() };
    env.root.setAttribute("data-theme", resolvedMode());
    env.root.setAttribute("data-accent", prefs.accent);
    env.root.setAttribute("data-accent-level", prefs.level);
    const color = env.themeColor?.background() ?? "";
    if (color !== "") env.themeColor?.set(color);
  };

  const notify = (): void => {
    for (const listener of listeners) listener();
  };

  // OS theme flips only matter while the user follows the system setting.
  const onSchemeChange = (): void => {
    if (prefs.mode !== "system") return;
    apply();
    notify();
  };

  env.darkQuery.addEventListener("change", onSchemeChange);
  apply();

  return {
    snapshot: () => snapshot,
    get: () => prefs,
    mode: resolvedMode,
    set: (patch) => {
      raw = { ...raw, ...patch, v: 1 };
      env.storage.setItem(THEME_STORAGE_KEY, JSON.stringify(raw));
      prefs = parseThemePrefs(raw);
      apply();
      notify();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose: () => {
      env.darkQuery.removeEventListener("change", onSchemeChange);
      listeners.clear();
    },
  };
}

let activeStore: ThemeStore | null = null;

/** Called once from app/main.tsx before the first render (the inline boot script already ran). */
export function initTheme(win: Window): void {
  activeStore?.dispose();
  activeStore = createThemeStore({
    storage: win.localStorage,
    root: win.document.documentElement,
    darkQuery: win.matchMedia("(prefers-color-scheme: dark)"),
    themeColor: {
      // body paints var(--bg), so its computed colour is --bg with every var() and calc() resolved.
      background: () => {
        const color = win.getComputedStyle(win.document.body).backgroundColor;
        return color === "rgba(0, 0, 0, 0)" ? "" : color;
      },
      set: (color) => win.document.querySelector('meta[name="theme-color"]')?.setAttribute("content", color),
    },
  });
}

export function getThemeStore(): ThemeStore | null {
  return activeStore;
}
