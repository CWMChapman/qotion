import { useSyncExternalStore } from "react";
import { isServerReachable, subscribeReachable } from "../../common/offline/connectivity.ts";
import { templatesStore, type TemplatesState } from "./store.ts";

// Selectors must return stable references or useSyncExternalStore loops.
export function useTemplates<T>(select: (state: TemplatesState) => T): T {
  return useSyncExternalStore(templatesStore.subscribe, () => select(templatesStore.getState()));
}

function subscribeConnection(onChange: () => void): () => void {
  const unsubscribe = subscribeReachable(onChange);
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    unsubscribe();
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

export function useConnected(): boolean {
  return useSyncExternalStore(subscribeConnection, () => navigator.onLine && isServerReachable());
}
