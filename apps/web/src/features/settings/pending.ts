import { ThemePrefs } from "@tn/core/contracts";
import { z } from "zod";

const PendingTheme = z.object({
  /** When the user last changed the theme on this device. */
  at: z.string(),
  /** Only the fields the user changed and the server has not stored yet. */
  patch: ThemePrefs.pick({ mode: true, accent: true, level: true }).partial(),
});
export type PendingTheme = z.infer<typeof PendingTheme>;

export interface PendingThemeStore {
  read(): PendingTheme | null;
  write(value: PendingTheme | null): void;
}

export function memoryPending(): PendingThemeStore {
  let current: PendingTheme | null = null;
  return {
    read: () => current,
    write: (value) => {
      current = value;
    },
  };
}

/** One unsynced theme change per signed-in user, kept across reloads; a corrupt entry is discarded. */
export function storedPending(storage: Pick<Storage, "getItem" | "setItem" | "removeItem">, userId: string): PendingThemeStore {
  const key = `tn:v1:theme-pending:${userId}`;
  return {
    read: () => {
      try {
        const parsed = PendingTheme.safeParse(JSON.parse(storage.getItem(key) ?? "null"));
        return parsed.success ? parsed.data : null;
      } catch {
        return null;
      }
    },
    write: (value) => {
      if (value === null) storage.removeItem(key);
      else storage.setItem(key, JSON.stringify(value));
    },
  };
}
