import { useSyncExternalStore } from "react";
import { oauthConsentStore, type OAuthConsentState } from "./store.ts";

// Selectors must return stable references or useSyncExternalStore loops.
export function useOAuthConsentStore<T>(select: (state: OAuthConsentState) => T): T {
  return useSyncExternalStore(oauthConsentStore.subscribe, () => select(oauthConsentStore.getState()));
}
