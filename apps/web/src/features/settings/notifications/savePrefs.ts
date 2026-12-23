import { useEffect, type RefObject } from "react";
import { NotificationPrefs } from "@tn/core/contracts";
import { ApiError } from "../../../common/api/index.ts";
import { resolveLocalZone } from "../../../common/time/localZone.ts";
import { notificationsApi } from "../../notifications/index.ts";

function isStale(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 409 || err.code === "STALE_VERSION");
}

export interface Stored {
  prefs: NotificationPrefs;
  version: number;
}

/**
 * Saves one change on top of the server's values, retrying once on a newer version.
 * `onServer` gets every version read back; resolves false when the retry was stale too.
 */
export async function saveChange(
  ctx: Parameters<typeof notificationsApi.getPrefs>[0],
  patch: Partial<NotificationPrefs>,
  io: { known: Stored; onServer: (stored: Stored) => void },
): Promise<boolean> {
  let server = io.known;
  const { onServer } = io;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      onServer(await notificationsApi.putPrefs(ctx, { ...server.prefs, ...patch, zone: resolveLocalZone() }, server.version));
      return true;
    } catch (err) {
      if (!isStale(err)) throw err;
      server = await notificationsApi.getPrefs(ctx);
      onServer(server);
    }
  }
  return false;
}

/** Another tab or device may have saved: reload when this tab is shown again. */
export function useRefreshOnVisible(
  at: {
    account: number | null;
    userId: Parameters<typeof notificationsApi.getPrefs>[0]["userId"] | null;
    workspaceId: Parameters<typeof notificationsApi.getPrefs>[0]["workspaceId"] | null;
    savingRef: RefObject<boolean>;
    writes: RefObject<number>;
  },
  to: { setPrefs: (prefs: NotificationPrefs) => void; setVersion: (version: number) => void },
): void {
  const { account, userId, workspaceId, savingRef, writes } = at;
  const { setPrefs, setVersion } = to; // state setters, stable across renders
  useEffect(() => {
    if (account === null || userId === null || workspaceId === null) return;
    let cancelled = false;
    const refresh = (): void => {
      if (document.visibilityState !== "visible" || savingRef.current) return;
      const seen = writes.current;
      void notificationsApi
        .getPrefs({ account, userId, workspaceId })
        .then((res) => {
          if (cancelled || seen !== writes.current) return;
          setPrefs(res.prefs);
          setVersion(res.version);
        })
        .catch(() => undefined); // a background refresh; the next save reports real failures
    };
    document.addEventListener("visibilitychange", refresh);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [account, userId, workspaceId, savingRef, writes, setPrefs, setVersion]);
}
