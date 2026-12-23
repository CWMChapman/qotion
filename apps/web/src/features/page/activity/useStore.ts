import { useSyncExternalStore } from "react";
import { activityStore, type ActivityState } from "./store.ts";

export function useActivity<T>(select: (state: ActivityState) => T): T {
  return useSyncExternalStore(activityStore.subscribe, () => select(activityStore.getState()));
}
