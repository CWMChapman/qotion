import { z } from "zod";

export const ThemeMode = z.enum(["light", "dark", "system"]).meta({ id: "ThemeMode" });
export type ThemeMode = z.infer<typeof ThemeMode>;

export const ThemeAccent = z
  .enum(["neutral", "blue", "teal", "green", "purple", "orange", "rose"])
  .meta({ id: "ThemeAccent" });
export type ThemeAccent = z.infer<typeof ThemeAccent>;

export const ThemeLevel = z.enum(["l1", "l2", "l3"]).meta({ id: "ThemeLevel" });
export type ThemeLevel = z.infer<typeof ThemeLevel>;

// Strict (writers). Stored in localStorage `tn:v1:theme`.
export const ThemePrefs = z
  .object({ v: z.literal(1), mode: ThemeMode, accent: ThemeAccent, level: ThemeLevel })
  .meta({ id: "ThemePrefsV1", description: "Local theme preferences" });
export type ThemePrefs = z.infer<typeof ThemePrefs>;

/**
 * Stamped on stored themes since mono ("neutral") became the default accent. Also hard-coded in the boot
 * script in apps/web/index.html.
 */
export const THEME_ACCENT_REV = 2;

// Stored form (localStorage and `user_prefs.theme`). The stamp is additive and optional.
export const StoredThemePrefs = ThemePrefs.extend({ accentRev: z.literal(THEME_ACCENT_REV).optional() });
export type StoredThemePrefs = z.infer<typeof StoredThemePrefs>;

export function stampTheme<T extends object>(theme: T): T & { accentRev: typeof THEME_ACCENT_REV } {
  return { ...theme, accentRev: THEME_ACCENT_REV };
}

export const DEFAULT_THEME: Readonly<ThemePrefs> = Object.freeze<ThemePrefs>({
  v: 1,
  mode: "system",
  accent: "neutral",
  level: "l1",
});

// Tolerant (readers): a bad field falls back to its own default; other fields are kept.
const ThemePrefsTolerant = z.object({
  mode: ThemeMode.catch(DEFAULT_THEME.mode),
  accent: ThemeAccent.catch(DEFAULT_THEME.accent),
  level: ThemeLevel.catch(DEFAULT_THEME.level),
});

/** Never throws: anything that is not an object yields DEFAULT_THEME. */
export function parseThemePrefs(raw: unknown): ThemePrefs {
  const result = ThemePrefsTolerant.safeParse(raw);
  if (!result.success) return { ...DEFAULT_THEME };
  return { v: 1, ...result.data };
}

const AccentStamp = z.object({ accentRev: z.literal(THEME_ACCENT_REV) });

/**
 * Reader for a stored theme. Themes saved before the stamp hold "blue" even when nobody chose it (the
 * whole theme was written on any change), so an unstamped blue reads as the default. Never throws.
 */
export function parseStoredThemePrefs(raw: unknown): ThemePrefs {
  const theme = parseThemePrefs(raw);
  if (theme.accent !== "blue" || AccentStamp.safeParse(raw).success) return theme;
  return { ...theme, accent: DEFAULT_THEME.accent };
}
