import type { ReactElement } from "react";
import { useOfflineStore } from "../useStore.ts";
import "./UpdateBanner.css";

/** Tells any waiting service worker to activate immediately, then reloads the page. */
export async function applyUpdateAndReload(): Promise<void> {
  if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
    const registration = await navigator.serviceWorker.getRegistration();
    if (registration?.waiting) {
      registration.waiting.postMessage({ type: "SKIP_WAITING" });
    }
  }
  window.location.reload();
}

export interface UpdateBannerProps {
  onReload?: () => Promise<void> | void;
}

/** Shown when a newer service worker or server protocol version requires a page reload. */
export function UpdateBanner({ onReload = applyUpdateAndReload }: UpdateBannerProps): ReactElement | null {
  const updateRequired = useOfflineStore((s) => s.updateRequired);
  if (!updateRequired) return null;

  return (
    <div className="update-banner" role="status">
      <span className="update-banner__text">A new version is available</span>
      <button
        type="button"
        className="update-banner__button"
        onClick={() => {
          void onReload();
        }}
      >
        Reload
      </button>
    </div>
  );
}
