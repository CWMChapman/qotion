import { useEffect, useSyncExternalStore } from "react";
import { type SocketEvent, getSocket } from "../../common/realtime/index.ts";
import { useAccount } from "../account/index.ts";
import { type DbState, type ServerEventMessage, databaseActions, databaseStore } from "./store.ts";

// The store reduces page and database events only; comment events on /ws belong to the comments feature.
function isDatabaseEvent(event: SocketEvent): event is ServerEventMessage {
  return !event.event.startsWith("comment.");
}

// Selectors must return stable references (events.ts memoises by identity) or this loops.
export function useDatabase<T>(select: (state: DbState) => T): T {
  return useSyncExternalStore(databaseStore.subscribe, () => select(databaseStore.getState()));
}

/**
 * Mount once inside <AccountGate>. Binds the store to the active user and workspace (a change clears it and
 * cancels every queued write) and feeds it that workspace's /ws events; `reset` refetches the loaded databases.
 * An account that is lost or switched away changes `useAccount()`, which rebinds and clears the store.
 */
export function useDatabaseScope(): void {
  const { accountIndex, userId, workspace } = useAccount();
  const workspaceId = workspace.id;
  useEffect(() => {
    databaseActions.bind({ userId, workspaceId });
    const socket = getSocket(accountIndex, userId, workspaceId);
    const offEvent = socket.subscribe((event) => {
      if (isDatabaseEvent(event)) databaseActions.applyEvent(event);
    });
    const offNotice = socket.onNotice((notice) => {
      if (notice.notice === "row.derived" && notice.workspaceId === workspaceId) databaseActions.refreshRow(notice.rowId);
    });
    const offReset = socket.onReset(() => databaseActions.onReset());
    return () => {
      offEvent();
      offNotice();
      offReset();
    };
  }, [accountIndex, userId, workspaceId]);
}
