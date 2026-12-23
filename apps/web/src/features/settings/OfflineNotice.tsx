import { useEffect, type ReactElement } from "react";
import { SettingsBanner } from "./SettingRow.tsx";

/**
 * Shown instead of a settings tab's data that cannot be loaded offline. Calls `onRetry` when the connection
 * returns, and offers it as a button.
 */
export function OfflineNotice({ onRetry }: { onRetry: () => void }): ReactElement {
  useEffect(() => {
    const retry = (): void => onRetry();
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [onRetry]);

  return <SettingsBanner onRetry={onRetry}>Connect to the internet to see this</SettingsBanner>;
}
