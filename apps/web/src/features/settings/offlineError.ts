import { OFFLINE_MESSAGES, OFFLINE_UNSUPPORTED, isNotCachedText } from "../../common/offline/errors.ts";

/** True when a load failed only because the device is offline. */
export function isOfflineLoad(error: string | null): boolean {
  return isNotCachedText(error);
}

/** Store error text for display: client-only offline codes never reach the screen. */
export function settingsErrorText(error: string): string {
  const offline = isNotCachedText(error) || error === OFFLINE_UNSUPPORTED || error === OFFLINE_MESSAGES[OFFLINE_UNSUPPORTED];
  return offline ? "You're offline — this needs a connection" : error;
}
