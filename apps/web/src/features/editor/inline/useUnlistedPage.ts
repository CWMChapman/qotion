import type { PageId, UserId, WorkspaceId } from "@tn/core/contracts";
import { useCallback, useSyncExternalStore } from "react";
import { activeWorkspace } from "../../../common/routing/index.ts";
import { unlistedStore, type UnlistedPage, type UnlistedScope } from "./unlistedStore.ts";

export interface MentionScope {
  userId: UserId;
  workspaceId: WorkspaceId;
}

/** Null while unknown (loading, offline, or the tree lists the page: pass `id` undefined then). */
export function useUnlistedPage(id: PageId | undefined, scope: MentionScope | null | undefined): UnlistedPage | null {
  const n = activeWorkspace()?.n;
  const account = n === undefined ? undefined : Number(n);
  const userId = scope?.userId;
  const workspaceId = scope?.workspaceId;
  const known = account !== undefined && userId !== undefined && workspaceId !== undefined;
  const key: UnlistedScope | null = known ? { account, userId, workspaceId } : null;

  const subscribe = useCallback(
    (listener: () => void) => {
      if (id === undefined || account === undefined || userId === undefined || workspaceId === undefined) return () => {};
      return unlistedStore.subscribe({ account, userId, workspaceId }, id, listener);
    },
    [id, account, userId, workspaceId],
  );
  return useSyncExternalStore(subscribe, () => (id === undefined || key === null ? null : unlistedStore.get(key, id)));
}
