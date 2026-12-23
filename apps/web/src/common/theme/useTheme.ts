import { useSyncExternalStore } from "react";
import { DEFAULT_THEME } from "@tn/core/contracts";
import type { ThemePrefs } from "@tn/core/contracts";
import { getThemeStore } from "./theme.ts";
import type { ThemeSnapshot } from "./theme.ts";

const FALLBACK: ThemeSnapshot = { prefs: DEFAULT_THEME, mode: "light" };

const subscribe = (onChange: () => void): (() => void) => {
  const store = getThemeStore();
  return store === null ? () => undefined : store.subscribe(onChange);
};

const getSnapshot = (): ThemeSnapshot => {
  const store = getThemeStore();
  return store === null ? FALLBACK : store.snapshot();
};

export function useTheme(): {
  prefs: ThemePrefs;
  mode: "light" | "dark";
  set: (patch: Partial<Omit<ThemePrefs, "v">>) => void;
} {
  const { prefs, mode } = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const set = (patch: Partial<Omit<ThemePrefs, "v">>): void => getThemeStore()?.set(patch);
  return { prefs, mode, set };
}
