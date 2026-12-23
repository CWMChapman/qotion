import { useEffect, useSyncExternalStore } from "react";
import { useAccountStore } from "../account/index.ts";
import { createInvitesStore, type InvitesState } from "./store.ts";

export const invitesStore = createInvitesStore();

export function useInvitesStore<T>(select: (state: InvitesState) => T): T {
  return useSyncExternalStore(invitesStore.subscribe, () => select(invitesStore.getState()));
}

/** Loads the signed-in user's pending invitations at boot and again whenever the window regains focus. */
export function useInvitesSync(): void {
  const accountIndex = useAccountStore((s) => s.current?.index ?? null);
  const userId = useAccountStore((s) => s.current?.user.userId ?? null);

  useEffect(() => {
    if (accountIndex === null || userId === null) {
      invitesStore.actions.setContext(null);
      return;
    }
    const ctx = { account: accountIndex, userId };
    invitesStore.actions.setContext(ctx);
    void invitesStore.actions.load(ctx);
    const onFocus = (): void => void invitesStore.actions.load(ctx);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [accountIndex, userId]);
}
