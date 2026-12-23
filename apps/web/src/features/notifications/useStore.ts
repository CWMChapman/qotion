import { useEffect, useSyncExternalStore } from "react";
import { getSocket } from "../../common/realtime/index.ts";
import { useAccountStore } from "../account/index.ts";
import { createNotificationsStore, type NotificationsState } from "./store.ts";

export const notificationsStore = createNotificationsStore();

export function useNotificationsStore<T>(select: (state: NotificationsState) => T): T {
  return useSyncExternalStore(notificationsStore.subscribe, () => select(notificationsStore.getState()));
}

/** Loads the active workspace inbox and syncs live notices / reconnects over `/ws`. */
export function useNotificationsSync(): void {
  const current = useAccountStore((s) => s.current);
  const workspace = useAccountStore((s) => s.workspace);
  const accountIndex = current?.index ?? null;
  const userId = current?.user.userId ?? null;
  const workspaceId = workspace?.workspace.id ?? null;

  useEffect(() => {
    if (accountIndex === null || userId === null || workspaceId === null) return;
    void notificationsStore.actions.load({ account: accountIndex, userId, workspaceId });
    const socket = getSocket(accountIndex, userId, workspaceId);
    const offNotice = socket.onNotice((notice) => {
      void notificationsStore.actions.handleNotice(notice);
    });
    const offCaughtUp = socket.onCaughtUp(() => {
      void notificationsStore.actions.handleCaughtUp();
    });
    const offReset = socket.onReset(() => {
      void notificationsStore.actions.handleReset();
    });
    return () => {
      offNotice();
      offCaughtUp();
      offReset();
    };
  }, [accountIndex, userId, workspaceId]);
}
