import { useEffect } from "react";
import { parseThemePrefs, PrefsResponseRead, type ThemePrefs } from "@tn/core/contracts";
import { api, requireOnline } from "../../common/api/index.ts";
import { getThemeStore, THEME_STORAGE_KEY } from "../../common/theme/theme.ts";
import { useAccountStore } from "../account/index.ts";
import { storedPending } from "./pending.ts";
import { createThemeSync } from "./sync.ts";

/** Server route for the signed-in user's preferences (apps/server prefs routes). */
export const PREFS_PATH = "/api/v1/me/prefs";

/** The look another tab just stored, or null for an unreadable or unrelated storage event. */
function otherTabLook(event: StorageEvent): ThemePrefs | null {
  if (event.key !== THEME_STORAGE_KEY || event.newValue === null) return null;
  try {
    return parseThemePrefs(JSON.parse(event.newValue));
  } catch {
    return null;
  }
}

/** Null-render: keeps the local theme in step with the signed-in account's server theme. */
export function ThemeSync({ account }: { account: number }): null {
  // Null until the store shows the URL's account, so the queued change, load and save share one identity.
  const userId = useAccountStore((s) => (s.current?.index === account ? s.current.user.userId : null));
  useEffect(() => {
    const store = getThemeStore();
    if (store === null || userId === null) return undefined;
    const sync = createThemeSync({
      theme: store,
      pending: storedPending(window.localStorage, userId),
      load: () => api().client.get(PREFS_PATH, PrefsResponseRead, { account, userId }),
      save: async (theme, version) =>
        requireOnline(
          api().gateway.mutate(
            { kind: "prefs.put", method: "PUT", path: PREFS_PATH, body: { theme }, account, userId, ifMatch: version },
            PrefsResponseRead,
          ),
        ),
    });
    const onStorage = (event: StorageEvent): void => {
      const look = otherTabLook(event);
      if (look !== null) sync.adopt(look);
    };
    const onOnline = (): void => sync.retry();
    window.addEventListener("storage", onStorage);
    window.addEventListener("online", onOnline);
    void sync.start();
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("online", onOnline);
      sync.stop();
    };
  }, [account, userId]);
  return null;
}
