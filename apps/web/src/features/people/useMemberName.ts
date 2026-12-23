import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useAccountStore } from "../account/index.ts";
import { loadMember, memberName, memberScope, subscribeMembers } from "./memberCache.ts";

/** A mentioned member's name from the shared workspace list; undefined while loading or for a non-member. */
export function useMemberName(userId: string): string | undefined {
  const current = useAccountStore((s) => s.current);
  const workspace = useAccountStore((s) => s.workspace);
  const scope = memberScope({ current, workspace });
  const account = scope?.account;
  const me = scope?.userId;
  const workspaceId = scope?.workspaceId;
  useEffect(() => {
    if (account === undefined || me === undefined || workspaceId === undefined) return;
    // On failure the label stays neutral; the next mention or menu retries.
    void loadMember({ account, userId: me, workspaceId }, userId).catch(() => undefined);
  }, [account, me, workspaceId, userId]);
  const read = useCallback(
    (): string | undefined =>
      account === undefined || me === undefined || workspaceId === undefined
        ? undefined
        : memberName({ account, userId: me, workspaceId }, userId),
    [account, me, workspaceId, userId],
  );
  return useSyncExternalStore(subscribeMembers, read);
}
